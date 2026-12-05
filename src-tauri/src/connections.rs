use crate::{sqlite::{Db,Result},store};
use serde_json::{json,Value as V};
// Bump when generation rules change so old recommendations cannot cross rule versions.
const GENERATION_VERSION:i64=3;
const SENSES:&str="SELECT s.id,s.group_id,e.lemma,s.meaning,pos.part_of_speech AS entry_part_of_speech,pos.manual AS pos_manual FROM senses s JOIN expressions e ON e.id=s.expression_id LEFT JOIN sense_pos_values pos ON pos.sense_id=s.id";
pub const TABLES:&[(&str,&[&str])]=&[
    ("custom_wordlists", &["id","name","normalized","description"]),
    ("wordlist_members", &["wordlist_id","sense_id"]),
    ("sense_relations", &["a_id","b_id","kind","note"]),
    ("relation_order", &["source_id","target_id","kind","position"]),
    ("sense_origins", &["sense_id","etymology","mnemonic","user_edited"]),
    ("sense_pos", &["sense_id","part_of_speech"]),
];
pub fn init(db:&Db)->Result<()> {
    db.transaction(||{
        db.batch(include_str!("connections.sql"))?;
        for table in ["sense_relations","relation_order"]{
            let sql=db.one("SELECT sql FROM sqlite_master WHERE type='table' AND name=?1",&[json!(table)])?;
            let definition=sql["sql"].as_str().ok_or("关联表结构无效")?;
            let missing:Vec<_>=["family","root"].into_iter().filter(|kind|!definition.contains(&format!("'{kind}'"))).collect();
            if !missing.is_empty(){
                let temporary=format!("{table}_kinds_migration");
                let replacement=format!("'antonym',{}",missing.iter().map(|kind|format!("'{kind}'")).collect::<Vec<_>>().join(","));
                let create=definition.replacen(table,&temporary,1).replace("'antonym'",&replacement);
                db.batch(&create)?;
                db.batch(&format!("INSERT INTO {temporary} SELECT * FROM {table};DROP TABLE {table};ALTER TABLE {temporary} RENAME TO {table};"))?;
            }
        }
        db.batch(include_str!("connections.sql"))
    })
}
fn id(p:&V,key:&str)->Result<V>{let value=store::field(p,key,36,true)?;uuid::Uuid::parse_str(value).map_err(|_|format!("{key} 无效"))?;Ok(json!(value))}
fn norm(text:&str)->String{text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()}
fn kind(p:&V)->Result<&str>{let kind=store::field(p,"kind",24,true)?;if !["synonym","antonym","family","root","spelling","sound"].contains(&kind){return Err("关联类型无效".into());}Ok(kind)}
pub fn sense(db:&Db,key:&V)->Result<V>{db.one("SELECT s.id,s.group_id,e.lemma,s.meaning,coalesce(origin.etymology,'') AS sense_etymology,coalesce(origin.mnemonic,'') AS sense_mnemonic,pos.part_of_speech AS entry_part_of_speech,pos.manual AS pos_manual FROM senses s JOIN expressions e ON e.id=s.expression_id LEFT JOIN sense_origins origin ON origin.sense_id=s.id LEFT JOIN sense_pos_values pos ON pos.sense_id=s.id WHERE s.id=?1",&[key.clone()])}
fn pair(source:&V,target:&V)->Result<(V,V)>{if source==target{return Err("不能关联义项自身".into());}if source.as_str()<target.as_str(){Ok((source.clone(),target.clone()))}else{Ok((target.clone(),source.clone()))}}
fn save_relation(db:&Db,source:&V,row:&V)->Result<()> {
    let target=id(row,"target_id")?;sense(db,&target)?;let(a,b)=pair(source,&target)?;let kind=kind(row)?;
    let note=store::field(row,"note",800,false)?;
    db.write("INSERT INTO sense_relations VALUES(?1,?2,?3,?4) ON CONFLICT(a_id,b_id,kind) DO UPDATE SET note=excluded.note",&[a,b,json!(kind),json!(note)])
}
fn lists(db:&Db)->Result<V>{Ok(json!(db.query("SELECT w.*,count(m.sense_id) AS count FROM custom_wordlists w LEFT JOIN wordlist_members m ON m.wordlist_id=w.id GROUP BY w.id ORDER BY w.normalized,w.id",&[])?))}
fn search(db:&Db,p:&V)->Result<V>{
    let q=norm(store::field(p,"q",200,false)?);let exclude=p["exclude"].as_str().unwrap_or_default();
    let rows=db.query(&format!("{SENSES} ORDER BY e.normalized,s.id"),&[])?;
    Ok(json!(rows.into_iter().filter(|row|row["id"]!=exclude && (q.is_empty() || norm(row["lemma"].as_str().unwrap_or_default()).contains(&q) || norm(row["meaning"].as_str().unwrap_or_default()).contains(&q))).take(60).collect::<Vec<_>>()))
}
fn relations(db:&Db,key:&V)->Result<V>{
    sense(db,key)?;
    Ok(json!(db.query("SELECT r.kind,r.note,s.id AS target_id,s.group_id,e.lemma,s.meaning FROM sense_relations r
        JOIN senses s ON s.id=CASE WHEN r.a_id=?1 THEN r.b_id ELSE r.a_id END JOIN expressions e ON e.id=s.expression_id
        LEFT JOIN relation_order ro ON ro.source_id=?1 AND ro.target_id=s.id AND ro.kind=r.kind
        WHERE r.a_id=?1 OR r.b_id=?1 ORDER BY r.kind,ro.position IS NULL,ro.position,e.normalized,s.id",&[key.clone()])?))
}
pub fn snapshot(db:&Db)->Result<V>{let mut result=json!({});for (table,_) in TABLES {result[*table]=json!(db.query(&format!("SELECT * FROM {table}"),&[])?);}crate::review::snapshot(db,&mut result)?;Ok(result)}
pub fn restore_snapshot(db:&Db,data:&V)->Result<()> {
    for row in data["sense_pos"].as_array().into_iter().flatten(){db.query("INSERT OR IGNORE INTO sense_pos VALUES(?1,?2)",&[row["sense_id"].clone(),row["part_of_speech"].clone()])?;}
    if let Some(rows)=data["sense_origins"].as_array(){for row in rows{db.query("INSERT OR IGNORE INTO sense_origins VALUES(?1,?2,?3,?4)",&[row["sense_id"].clone(),row["etymology"].clone(),row["mnemonic"].clone(),row["user_edited"].clone()])?;}}
    db.batch("DELETE FROM relation_order;DELETE FROM sense_relations;DELETE FROM wordlist_members;")?;
    for row in data["wordlist_members"].as_array().into_iter().flatten(){db.write("INSERT INTO wordlist_members VALUES(?1,?2)",&[row["wordlist_id"].clone(),row["sense_id"].clone()])?;}
    for row in data["sense_relations"].as_array().into_iter().flatten(){db.write("INSERT INTO sense_relations VALUES(?1,?2,?3,?4)",&[row["a_id"].clone(),row["b_id"].clone(),row["kind"].clone(),row["note"].clone()])?;}
    for row in data["relation_order"].as_array().into_iter().flatten(){db.write("INSERT INTO relation_order VALUES(?1,?2,?3,?4)",&[row["source_id"].clone(),row["target_id"].clone(),row["kind"].clone(),row["position"].clone()])?;}
    crate::review::restore_snapshot(db,data)?;
    crate::sense_origins::backfill(db)?;
    Ok(())
}
pub fn merge(db:&Db,source:&V,target:&V)->Result<()> {
    crate::sense_notes::merge(db,source,target)?;
    crate::sense_origins::merge(db,source,target)?;
    crate::sense_pos::merge(db,source,target)?;
    crate::review::merge(db,source,target)?;
    for row in db.query("SELECT * FROM relation_order WHERE source_id=?1 OR target_id=?1",&[source.clone()])?{
        let from=if row["source_id"]==*source{target.clone()}else{row["source_id"].clone()};
        let to=if row["target_id"]==*source{target.clone()}else{row["target_id"].clone()};
        if from!=to{db.query("INSERT OR IGNORE INTO relation_order VALUES(?1,?2,?3,?4)",&[from,to,row["kind"].clone(),row["position"].clone()])?;}
    }

    db.query("INSERT OR IGNORE INTO wordlist_members SELECT wordlist_id,?2 FROM wordlist_members WHERE sense_id=?1",&[source.clone(),target.clone()])?;
    for row in db.query("SELECT * FROM sense_relations WHERE a_id=?1 OR b_id=?1",&[source.clone()])?{
        let other=if row["a_id"]==*source {&row["b_id"]}else{&row["a_id"]};if other==target{continue;}
        let(a,b)=pair(target,other)?;
        db.query("INSERT OR IGNORE INTO sense_relations VALUES(?1,?2,?3,?4)",&[a,b,row["kind"].clone(),row["note"].clone()])?;
    }
    Ok(())
}
fn distance(a:&str,b:&str)->usize{
    let b:Vec<_>=b.chars().collect();let mut previous:Vec<usize>=(0..=b.len()).collect();
    for(i,x)in a.chars().enumerate(){let mut current=vec![i+1;b.len()+1];for(j,y)in b.iter().enumerate(){current[j+1]=(previous[j+1]+1).min(current[j]+1).min(previous[j]+usize::from(x!=*y));}previous=current;}previous[b.len()]
}
fn ipa(db:&Db,key:&V)->Result<Option<String>>{
    for row in db.query("SELECT learning FROM occurrences WHERE sense_id=?1 AND learning IS NOT NULL ORDER BY rowid DESC",&[key.clone()])?{
        let Ok(value)=serde_json::from_str::<V>(row["learning"].as_str().unwrap_or_default()) else{continue;};
        for name in ["ipa_uk","ipa_us"] {if let Some(text)=value[name].as_str(){let text=text.chars().filter(|c|!c.is_whitespace() && !"/[]ˈˌː.‿".contains(*c)).collect::<String>();if !text.is_empty(){return Ok(Some(text));}}}
    }Ok(None)
}
fn similar(db:&Db,p:&V)->Result<V>{
    let key=id(p,"id")?;let source=sense(db,&key)?;let kind=kind(p)?;
    if !["spelling","sound"].contains(&kind){return Err("此类型请使用 AI 推荐或手动添加".into());}
    let source_text=if kind=="sound"{ipa(db,&key)?}else{Some(norm(source["lemma"].as_str().unwrap_or_default()))};
    let Some(text)=source_text else{return Ok(json!({"choices":[],"hint":"此义项没有已保存的音标，暂不能比较读音。可手动搜索并添加。"}));};
    let mut choices=Vec::new();
    for row in db.query(&format!("{SENSES} WHERE s.id<>?1 AND NOT EXISTS(SELECT 1 FROM sense_relations r WHERE r.kind=?2 AND ((r.a_id=?1 AND r.b_id=s.id) OR (r.b_id=?1 AND r.a_id=s.id)))"),&[key,json!(kind)])?{
        let other=if kind=="sound"{ipa(db,&row["id"])?}else{Some(norm(row["lemma"].as_str().unwrap_or_default()))};
        let Some(other)=other else{continue;};if kind=="spelling" && other==text{continue;}
        let length=text.chars().count().max(other.chars().count());if length==0{continue;}
        let score=1.0-distance(&text,&other) as f64/length as f64;
        if score>=0.5{choices.push(json!({"target_id":row["id"],"lemma":row["lemma"],"meaning":row["meaning"],"kind":kind,"score":score,"note":if kind=="sound"{"已保存音标的符号序列相似，请试听核对"}else{"拼写相似，请核对是否需要关联"}}));}
    }
    choices.sort_by(|a,b|b["score"].as_f64().partial_cmp(&a["score"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));choices.truncate(20);
    Ok(json!({"choices":choices,"hint":if kind=="sound"{"只比较已保存的音标，结果需试听确认。"}else{"根据字符编辑距离筛选，尚未保存任何关联。"}}))
}
pub fn comparison_input(db:&Db,p:&V)->Result<V>{
    let source=id(p,"id")?;let target=id(p,"target_id")?;pair(&source,&target)?;
    let context=if !p["reading_selection"].is_null(){
        let (doc,_,_,surface,context)=store::selection(db,&p["reading_selection"])?;
        let title=db.one("SELECT title FROM documents WHERE id=?1",&[doc])?;
        json!({"context":context,"surface":surface,"title":title["title"]})
    }else{
        let context_id=id(p,"context_id")?;
        db.one("SELECT o.context,o.surface,o.context_meaning,d.title FROM occurrences o JOIN documents d ON d.id=o.document_id WHERE o.id=?1 AND o.sense_id=?2",&[context_id,source.clone()])?
    };
    Ok(json!({"source":sense(db,&source)?,"target":sense(db,&target)?,"context":context}))
}
pub fn comparison_all_input(db:&Db,p:&V)->Result<V>{
    let targets=p["target_ids"].as_array().filter(|rows|!rows.is_empty() && rows.len()<=6).ok_or("每批请选择 1–6 个比较义项")?;
    let mut seen=std::collections::HashSet::new();let mut input=V::Null;let mut senses=Vec::new();
    for target in targets {
        let target=id(&json!({"id":target}),"id")?;
        if !seen.insert(target.clone().to_string()){return Err("比较义项不能重复".into());}
        let row=comparison_input(db,&json!({"id":p["id"],"context_id":p["context_id"],"reading_selection":p["reading_selection"],"target_id":target}))?;
        senses.push(row["target"].clone());if input.is_null(){input=row;}
    }
    input.as_object_mut().unwrap().remove("target");input["targets"]=json!(senses);Ok(input)
}
fn with_entry_pos(db:&Db,mut rows:Vec<V>)->Result<Vec<V>> {
    let ids:Vec<_>=rows.iter().map(|row|row["id"].clone()).collect();
    let history=db.query("SELECT sense_id AS id,surface AS source_surface,learning FROM occurrences WHERE sense_id IN (SELECT value FROM json_each(?1)) AND learning IS NOT NULL ORDER BY rowid DESC",&[json!(json!(ids).to_string())])?;
    for row in &mut rows {
        let own=crate::ai::sense_entry_pos(row);if !own.is_null(){row["entry_part_of_speech"]=own;continue;}
        let notes:Vec<_>=history.iter().filter(|note|note["id"]==row["id"]).collect();
        let explicit=notes.iter().map(|note|crate::ai::sense_entry_pos(note)).find(|pos|!pos.is_null());
        row["entry_part_of_speech"]=explicit.unwrap_or_else(||{
            let own=crate::ai::infer_legacy_entry_pos(row);if !own.is_null(){return own;}
            notes.iter().map(|note|{let mut combined=row.clone();combined["learning"]=note["learning"].clone();combined["source_surface"]=note["source_surface"].clone();crate::ai::infer_legacy_entry_pos(&combined)}).find(|pos|!pos.is_null()).unwrap_or(V::Null)
        });
    }
    Ok(rows)
}
fn source_with_pos(db:&Db,key:&V)->Result<V>{Ok(with_entry_pos(db,vec![sense(db,key)?])?.remove(0))}
fn cache_meaning(input:&V)->V {json!(json!({"meaning":input["source"]["meaning"],"entry_part_of_speech":input["source"]["entry_part_of_speech"]}).to_string())}

pub fn recommendation_batch(db:&Db,p:&V)->Result<V>{
    let key=id(p,"id")?;let kind=kind(p)?;if !["synonym","antonym","family","root"].contains(&kind){return Err("此类型不支持 AI 词项推荐".into());}
    let cursor=store::field(p,"cursor",36,false)?;if !cursor.is_empty(){uuid::Uuid::parse_str(cursor).map_err(|_|"推荐游标无效")?;}
    let eligible="s.id<>?1 AND NOT EXISTS(SELECT 1 FROM sense_relations r WHERE r.kind=?3 AND ((r.a_id=?1 AND r.b_id=s.id) OR (r.b_id=?1 AND r.a_id=s.id)))";
    let mut expressions=db.query(&format!("SELECT e.id FROM expressions e WHERE e.id>?2 AND EXISTS(SELECT 1 FROM senses s WHERE s.expression_id=e.id AND {eligible}) ORDER BY e.id LIMIT 401"),&[key.clone(),json!(cursor),json!(kind)])?;
    let next=if expressions.len()>400{expressions.pop();expressions.last().unwrap()["id"].clone()}else{V::Null};
    let mut candidates=Vec::new();
    for expression in expressions {
        candidates.extend(db.query(&format!("{SENSES} WHERE e.id=?2 AND {eligible} ORDER BY s.id"),&[key.clone(),expression["id"].clone(),json!(kind)])?);
    }
    Ok(json!({"source":source_with_pos(db,&key)?,"candidates":with_entry_pos(db,candidates)?,"next":next,"kind":kind}))
}
pub fn generation_input(db:&Db,p:&V)->Result<V>{
    let key=id(p,"id")?;let kind=kind(p)?;
    if !["synonym","antonym","family","root"].contains(&kind){return Err("此类型请使用本地相似度推荐".into());}
    let source=source_with_pos(db,&key)?;
    Ok(json!({"source":{"lemma":source["lemma"],"meaning":source["meaning"],"entry_part_of_speech":source["entry_part_of_speech"]},"kind":kind}))
}
pub fn generated_cache(db:&Db,p:&V,input:&V)->Result<Option<V>>{
    let provider=store::field(p,"endpoint",500,true)?;let model=store::field(p,"model",200,true)?;
    let rows=db.query("SELECT words FROM relation_candidate_cache WHERE source_id=?1 AND kind=?2 AND provider=?3 AND model=?4 AND version=?7 AND lemma=?5 AND meaning=?6",&[id(p,"id")?,input["kind"].clone(),json!(provider),json!(model),input["source"]["lemma"].clone(),cache_meaning(input),json!(GENERATION_VERSION)])?;
    rows.first().map(|row|serde_json::from_str(row["words"].as_str().unwrap_or_default()).map_err(|_|"候选缓存格式无效".into())).transpose()
}
pub fn save_generated_cache(db:&Db,p:&V,input:&V,words:&V)->Result<()>{
    let current=generation_input(db,p)?;if current!=*input{return Err("当前词条或释义已变化，请重新推荐".into());}
    db.query("INSERT INTO relation_candidate_cache VALUES(?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(source_id,kind,provider,model,version) DO UPDATE SET lemma=excluded.lemma,meaning=excluded.meaning,words=excluded.words",
        &[id(p,"id")?,input["kind"].clone(),input["source"]["lemma"].clone(),cache_meaning(input),json!(store::field(p,"endpoint",500,true)?),json!(store::field(p,"model",200,true)?),json!(GENERATION_VERSION),json!(words.to_string())])?;Ok(())
}
pub fn match_generated(db:&Db,p:&V,words:&V)->Result<V>{
    let key=id(p,"id")?;let kind=kind(p)?;let source=source_with_pos(db,&key)?;
    let words=words.as_array().filter(|words|words.len()<=120).ok_or("候选词列表无效")?;
    let existing=relations(db,&key)?;
    let linked:std::collections::HashSet<String>=existing.as_array().unwrap().iter().filter(|row|row["kind"]==kind).map(|row|row["target_id"].as_str().unwrap().to_owned()).collect();
    let mut seen=std::collections::HashSet::new();let mut choices=Vec::new();let mut unmatched=Vec::new();let mut matched_words=0;let mut pos_filtered=0;
    for word in words {
        let word=store::field(&json!({"word":word}),"word",120,true)?.to_owned();let normalized=norm(&word);
        let exact=db.query(&format!("{SENSES} WHERE e.normalized=?1 ORDER BY s.id"),&[json!(normalized)])?;
        let (rows,inflected)=if !exact.is_empty(){(exact,false)}else{
            let forms=store::matching_inflections(db,&word)?;
            (db.query(&format!("{SENSES} WHERE e.normalized IN (SELECT value FROM json_each(?1)) ORDER BY e.normalized,s.id"),&[json!(json!(forms).to_string())])?,true)
        };
        let rows=with_entry_pos(db,rows)?;
        let rows:Vec<_>=rows.into_iter().filter(|row|{
            let keep=crate::ai::relation_pos_matches(&source,row,kind);if !keep{pos_filtered+=1;}keep
        }).collect();
        if rows.is_empty(){unmatched.push(json!(word));continue;}
        matched_words+=1;
        for row in rows {
            let id=row["id"].as_str().unwrap();
            if row["id"]==key || linked.contains(id) || !seen.insert(id.to_owned()){continue;}
            let note=if inflected{format!("由候选词 {word} 匹配到词形，请核对义项")}else{String::new()};
            choices.push(json!({"target_id":row["id"],"lemma":row["lemma"],"meaning":row["meaning"],"kind":kind,"entry_part_of_speech":row["entry_part_of_speech"],"note":note}));
        }
    }
    Ok(json!({"choices":choices,"generated_count":words.len(),"matched_words":matched_words,"pos_filtered":pos_filtered,"source_entry_part_of_speech":source["entry_part_of_speech"],"unmatched":unmatched}))
}
pub fn copy_preview(db:&Db,p:&V)->Result<V>{
    let target=id(p,"id")?;let source=id(p,"source_id")?;pair(&target,&source)?;let kind=kind(p)?;
    let existing=relations(db,&target)?;
    let existing:std::collections::HashSet<String>=existing.as_array().unwrap().iter().filter(|row|row["kind"]==kind).map(|row|row["target_id"].as_str().unwrap().to_owned()).collect();
    let rows=relations(db,&source)?.as_array().unwrap().iter().filter(|row|row["kind"]==kind && row["target_id"]!=target && !existing.contains(row["target_id"].as_str().unwrap())).cloned().collect::<Vec<_>>();
    Ok(json!({"source":sense(db,&source)?,"rows":rows}))
}
pub fn run(db:&Db,op:&str,p:&V)->Result<V>{
    match op {
        "relation_search"=>search(db,p),
        "relation_graph"=>{
            let key=id(p,"id")?;
            Ok(json!({"sense":sense(db,&key)?,"relations":relations(db,&key)?,
                "link_count":db.one("SELECT count(*) AS count FROM occurrences WHERE sense_id=?1",&[key])?["count"]}))
        },
        "relation_copy_preview"=>copy_preview(db,p),
        "relation_similar"=>similar(db,p),
        "wordlists"=>lists(db),
        "wordlist_members"=>{let key=id(p,"id")?;db.one("SELECT id FROM custom_wordlists WHERE id=?1",&[key.clone()])?;Ok(json!(db.query(&format!("{SENSES} JOIN wordlist_members m ON m.sense_id=s.id WHERE m.wordlist_id=?1 ORDER BY e.normalized,s.id"),&[key])?))},
        "sense_connections"=>{let key=id(p,"id")?;Ok(json!({"sense":sense(db,&key)?,"relations":relations(db,&key)?,"lists":lists(db)?,"memberships":db.query("SELECT wordlist_id FROM wordlist_members WHERE sense_id=?1",&[key.clone()])?,"links":db.query("SELECT o.id,o.document_id,d.title,o.surface,o.context,o.context_meaning,o.learning FROM occurrences o JOIN documents d ON d.id=o.document_id WHERE o.sense_id=?1 ORDER BY d.title,o.start",&[key])?}))},
        _=>db.transaction(||{
            match op {
                "relation_copy"=>{
                    let target=id(p,"id")?;let kind=kind(p)?;let preview=copy_preview(db,p)?;
                    let selected=p["target_ids"].as_array().filter(|rows|!rows.is_empty() && rows.len()<=10000).ok_or("请选择要复制的关联")?;
                    let requested:std::collections::HashSet<String>=selected.iter().map(|row|id(&json!({"id":row}),"id").map(|id|id.as_str().unwrap().to_owned())).collect::<Result<_>>()?;
                    let source=id(p,"source_id")?;
                    let source_rows=relations(db,&source)?;
                    if requested.iter().any(|key|!source_rows.as_array().unwrap().iter().any(|row|row["kind"]==kind && row["target_id"]==*key && row["target_id"]!=target)){return Err("来源关联已变化，请重新选择".into());}
                    let mut order:Vec<V>=relations(db,&target)?.as_array().unwrap().iter().filter(|row|row["kind"]==kind).map(|row|row["target_id"].clone()).collect();
                    for row in preview["rows"].as_array().unwrap().iter().filter(|row|requested.contains(row["target_id"].as_str().unwrap())){
                        save_relation(db,&target,&json!({"target_id":row["target_id"],"kind":kind}))?;
                        order.push(row["target_id"].clone());
                    }
                    for (index,key) in order.iter().enumerate(){db.query("INSERT INTO relation_order VALUES(?1,?2,?3,?4) ON CONFLICT(source_id,target_id,kind) DO UPDATE SET position=excluded.position",&[target.clone(),key.clone(),json!(kind),json!(index)])?;}
                },
                "relation_reorder"=>{
                    let source=id(p,"id")?;let kind=kind(p)?;
                    let rows=p["target_ids"].as_array().ok_or("排序列表无效")?;
                    let current=relations(db,&source)?;let expected:std::collections::HashSet<String>=current.as_array().unwrap().iter().filter(|row|row["kind"]==kind).map(|row|row["target_id"].as_str().unwrap().to_owned()).collect();
                    let mut seen=std::collections::HashSet::new();
                    for row in rows {let target=id(&json!({"id":row}),"id")?;if !seen.insert(target.as_str().unwrap().to_owned()){return Err("排序义项重复".into());}}
                    if seen!=expected{return Err("关联列表已变化，请刷新后重试排序".into());}
                    db.query("DELETE FROM relation_order WHERE source_id=?1 AND kind=?2",&[source.clone(),json!(kind)])?;
                    for(index,target)in rows.iter().enumerate(){db.write("INSERT INTO relation_order VALUES(?1,?2,?3,?4)",&[source.clone(),target.clone(),json!(kind),json!(index)])?;}
                },
                "relation_save"=>{let source=id(p,"id")?;sense(db,&source)?;let rows=p["rows"].as_array().filter(|rows|!rows.is_empty() && rows.len()<=200).ok_or("请选择要保存的关联")?;for row in rows{save_relation(db,&source,row)?;}},
                "relation_delete"=>{let source=id(p,"id")?;let target=id(p,"target_id")?;let(a,b)=pair(&source,&target)?;let kind=kind(p)?;
                    db.query("DELETE FROM relation_order WHERE kind=?3 AND ((source_id=?1 AND target_id=?2) OR (source_id=?2 AND target_id=?1))",&[a.clone(),b.clone(),json!(kind)])?;
                    db.write("DELETE FROM sense_relations WHERE a_id=?1 AND b_id=?2 AND kind=?3",&[a,b,json!(kind)])?;},
                "wordlist_save"=>{let name=store::field(p,"name",80,true)?;let normalized=norm(name);let description=store::field(p,"description",400,false)?;let key=if p["id"].is_null(){json!(uuid::Uuid::new_v4().to_string())}else{id(p,"id")?};
                    if !db.query("SELECT id FROM custom_wordlists WHERE normalized=?1 AND id<>?2",&[json!(normalized),key.clone()])?.is_empty(){return Err("已有同名词单".into());}
                    if !p["id"].is_null(){db.one("SELECT id FROM custom_wordlists WHERE id=?1",&[key.clone()])?;}
                    db.write("INSERT INTO custom_wordlists VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET name=excluded.name,normalized=excluded.normalized,description=excluded.description",&[key.clone(),json!(name),json!(normalized),json!(description)])?;
                    db.batch("DELETE FROM operation_history")?;return Ok(key);
                },
                "wordlist_delete"=>{let key=id(p,"id")?;db.write("DELETE FROM custom_wordlists WHERE id=?1",&[key])?;},
                "wordlist_membership"=>{let list=id(p,"wordlist_id")?;db.one("SELECT id FROM custom_wordlists WHERE id=?1",&[list.clone()])?;let rows=p["sense_ids"].as_array().filter(|rows|!rows.is_empty() && rows.len()<=200).ok_or("请选择义项")?;
                    for key in rows {let key=id(&json!({"id":key}),"id")?;sense(db,&key)?;
                        let sql=if p["remove"]==true{"DELETE FROM wordlist_members WHERE wordlist_id=?1 AND sense_id=?2"}else{"INSERT OR IGNORE INTO wordlist_members VALUES(?1,?2)"};db.query(sql,&[list.clone(),key])?;}
                },
                _=>return Err("未知词项关联操作".into()),
            }
            db.batch("DELETE FROM operation_history")?;Ok(V::Null)
        }),
    }
}
