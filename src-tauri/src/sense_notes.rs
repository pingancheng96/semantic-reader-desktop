use crate::{sqlite::{Db,Result},store};
use serde_json::{json,Value as V};
use uuid::Uuid;
use base64::{engine::general_purpose::STANDARD,Engine};
pub fn init(db:&Db)->Result<()>{db.batch("CREATE TABLE IF NOT EXISTS shared_notes(id TEXT PRIMARY KEY,body TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shared_note_members(note_id TEXT NOT NULL REFERENCES shared_notes(id) ON DELETE CASCADE,sense_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,PRIMARY KEY(note_id,sense_id));
CREATE TABLE IF NOT EXISTS shared_note_images(id TEXT PRIMARY KEY,note_id TEXT NOT NULL REFERENCES shared_notes(id) ON DELETE CASCADE,mime TEXT NOT NULL,data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS shared_notes_by_sense ON shared_note_members(sense_id,note_id);
CREATE TRIGGER IF NOT EXISTS shared_note_member_removed AFTER DELETE ON shared_note_members BEGIN
 UPDATE shared_notes SET revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER) WHERE id=OLD.note_id;
 DELETE FROM shared_notes WHERE id=OLD.note_id AND NOT EXISTS(SELECT 1 FROM shared_note_members WHERE note_id=OLD.note_id); END;")}
fn id(p:&V,key:&str)->Result<V>{let s=store::field(p,key,36,true)?;Uuid::parse_str(s).map_err(|_|format!("{key} 无效"))?;Ok(json!(s))}
fn body(p:&V)->Result<&str>{p["body"].as_str().filter(|s|s.chars().count()<=20000&&!s.contains('\0')).ok_or("笔记格式无效或超过 20000 字符".into())}
fn get(db:&Db,key:&V)->Result<V>{let mut row=db.one("SELECT * FROM shared_notes WHERE id=?1",&[key.clone()])?;row["members"]=json!(db.query("SELECT s.id,e.lemma,s.meaning,p.part_of_speech AS entry_part_of_speech FROM shared_note_members m JOIN senses s ON s.id=m.sense_id JOIN expressions e ON e.id=s.expression_id LEFT JOIN sense_pos_values p ON p.sense_id=s.id WHERE m.note_id=?1 ORDER BY e.normalized,s.id",&[key.clone()])?);Ok(row)}
fn checked(db:&Db,p:&V)->Result<V>{let key=id(p,"id")?;let row=get(db,&key)?;if row["revision"]!=p["revision"]{return Err("笔记已在其他位置更新，请保留你的文字并重新加载后再编辑".into());}Ok(row)}
pub fn run(db:&Db,op:&str,p:&V)->Result<V>{
 if op=="shared_note_image_path"{use std::io::Read;let path=store::field(p,"path",4096,true)?;let mut bytes=Vec::new();std::fs::File::open(path).map_err(|_|"无法读取图片")?.take(10*1024*1024+1).read_to_end(&mut bytes).map_err(|_|"无法读取图片")?;let data=STANDARD.encode(&bytes);let mime=if bytes.starts_with(b"\x89PNG"){"image/png"}else if bytes.starts_with(&[255,216,255]){"image/jpeg"}else if bytes.starts_with(b"GIF"){"image/gif"}else{"image/webp"};return run(db,"shared_note_image_add",&json!({"id":p["id"],"mime":mime,"data":data}));}
if op=="shared_notes_list"{let sense=id(p,"sense_id")?;crate::connections::sense(db,&sense)?;let mut notes=Vec::new();for row in db.query("SELECT n.id FROM shared_notes n JOIN shared_note_members m ON m.note_id=n.id WHERE m.sense_id=?1 ORDER BY n.created_at DESC,n.id DESC",&[sense])?{notes.push(get(db,&row["id"])?);}return Ok(json!(notes));}
 if op=="shared_note_images"{let key=id(p,"id")?;get(db,&key)?;return Ok(json!(db.query("SELECT id,mime,data FROM shared_note_images WHERE note_id=?1",&[key])?));}
 db.transaction(||{match op{
 "shared_note_image_add"=>{let key=id(p,"id")?;get(db,&key)?;let(mime,data)=image_fields(p)?;let image=json!(Uuid::new_v4().to_string());db.write("INSERT INTO shared_note_images VALUES(?1,?2,?3,?4)",&[image.clone(),key,json!(mime),json!(data)])?;Ok(json!({"id":image,"mime":mime,"data":data}))},
 "shared_note_create"=>{let sense=id(p,"sense_id")?;crate::connections::sense(db,&sense)?;let key=json!(Uuid::new_v4().to_string());db.write("INSERT INTO shared_notes VALUES(?1,'',1,CAST(strftime('%s','now') AS INTEGER),CAST(strftime('%s','now') AS INTEGER))",&[key.clone()])?;db.write("INSERT INTO shared_note_members VALUES(?1,?2)",&[key.clone(),sense])?;get(db,&key)},
 "shared_note_save"=>{let row=checked(db,p)?;db.write("UPDATE shared_notes SET body=?1,revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER) WHERE id=?2",&[json!(body(p)?),row["id"].clone()])?;get(db,&row["id"])},
 "shared_note_link"=>{let row=checked(db,p)?;let target=id(p,"target_id")?;crate::connections::sense(db,&target)?;db.query("INSERT OR IGNORE INTO shared_note_members VALUES(?1,?2)",&[row["id"].clone(),target])?;db.write("UPDATE shared_notes SET revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER) WHERE id=?1",&[row["id"].clone()])?;get(db,&row["id"])},
 "shared_note_unlink"=>{let row=checked(db,p)?;let sense=id(p,"sense_id")?;if row["members"].as_array().unwrap().len()<2{return Err("这是唯一关联，请先关联其他义项，或选择删除整条笔记".into());}db.write("DELETE FROM shared_note_members WHERE note_id=?1 AND sense_id=?2",&[row["id"].clone(),sense])?;get(db,&row["id"])},
 "shared_note_delete"=>{let row=checked(db,p)?;if p["confirm"]!=true{return Err("请确认删除所有义项下的这条共享笔记".into());}db.write("DELETE FROM shared_notes WHERE id=?1",&[row["id"].clone()])?;Ok(V::Null)},
 _=>Err("未知笔记操作".into())}})
}
pub fn merge(db:&Db,source:&V,target:&V)->Result<()>{db.query("INSERT OR IGNORE INTO shared_note_members SELECT note_id,?2 FROM shared_note_members WHERE sense_id=?1",&[source.clone(),target.clone()])?;db.query("UPDATE shared_notes SET revision=revision+1 WHERE id IN (SELECT note_id FROM shared_note_members WHERE sense_id=?1)",&[source.clone()]).map(|_|())}
pub fn snapshot(db:&Db)->Result<V>{Ok(json!({"shared_note_images":db.query("SELECT * FROM shared_note_images ORDER BY id",&[])?,"shared_notes":db.query("SELECT * FROM shared_notes ORDER BY id",&[])?,"shared_note_members":db.query("SELECT * FROM shared_note_members ORDER BY note_id,sense_id",&[])?}))}
pub fn restore_snapshot(db:&Db,v:&V)->Result<()>{db.batch("DELETE FROM shared_notes;")?;for row in v["shared_notes"].as_array().into_iter().flatten(){db.write("INSERT INTO shared_notes VALUES(?1,?2,?3,?4,?5)",&[row["id"].clone(),row["body"].clone(),row["revision"].clone(),row["created_at"].clone(),row["updated_at"].clone()])?;}for row in v["shared_note_members"].as_array().into_iter().flatten(){db.write("INSERT INTO shared_note_members VALUES(?1,?2)",&[row["note_id"].clone(),row["sense_id"].clone()])?;}for row in v["shared_note_images"].as_array().into_iter().flatten(){db.write("INSERT INTO shared_note_images VALUES(?1,?2,?3,?4)",&[row["id"].clone(),row["note_id"].clone(),row["mime"].clone(),row["data"].clone()])?;}Ok(())}
pub fn backup_field(row:&V,col:&str)->Result<V>{if col=="body"{return body(row).map(|s|json!(s));}row[col].as_i64().filter(|n|*n>=if col=="revision"{1}else{0}).map(|n|json!(n)).ok_or("笔记版本或时间无效".into())}

pub fn image_fields(p:&V)->Result<(&str,&str)>{
 let mime=p["mime"].as_str().ok_or("图片类型无效")?;
 let data=p["data"].as_str().filter(|s|s.len()<=14_000_000).ok_or("图片不能超过 10 MB")?;
 let bytes=STANDARD.decode(data).map_err(|_|"图片数据无效")?;
 if bytes.len()>10*1024*1024{return Err("图片不能超过 10 MB".into());}
 let valid=match mime{"image/png"=>bytes.starts_with(b"\x89PNG\r\n\x1a\n"),"image/jpeg"=>bytes.starts_with(&[255,216,255]),"image/gif"=>bytes.starts_with(b"GIF87a")||bytes.starts_with(b"GIF89a"),"image/webp"=>bytes.starts_with(b"RIFF")&&bytes.get(8..12)==Some(b"WEBP"),_=>false};
 if !valid{return Err("仅支持 PNG、JPEG、GIF、WebP 图片".into());}Ok((mime,data))
}

fn checked_link(value:&str)->Result<reqwest::Url>{
 let url=reqwest::Url::parse(value).map_err(|_|"笔记链接无效")?;
 if value.len()>4096||!url.username().is_empty()||url.password().is_some()||!matches!(url.scheme(),"http"|"https"|"mailto")||if url.scheme()=="mailto"{url.path().is_empty()}else{url.host().is_none()}{return Err("仅支持 HTTP、HTTPS 或邮件链接".into());}
 Ok(url)
}
pub fn open_link(p:&V)->Result<V>{
 let url=checked_link(store::field(p,"url",4096,true)?)?;
 let opener=match std::env::consts::OS{"macos"=>"/usr/bin/open","windows"=>"explorer.exe",_=>"xdg-open"};
 std::process::Command::new(opener).arg(url.as_str()).spawn().map_err(|_|"无法打开笔记链接")?;Ok(V::Null)
}

#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn image_attachments_survive_backup_and_shared_membership(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);let note=link(&db,&note,&senses[1]);
  let data=STANDARD.encode(b"\x89PNG\r\n\x1a\nfixture");let image=run(&db,"shared_note_image_add",&json!({"id":note["id"],"mime":"image/png","data":data})).unwrap();
  assert_eq!(get(&db,&note["id"]).unwrap()["revision"],note["revision"]);
  assert!(run(&db,"shared_note_image_add",&json!({"id":Uuid::new_v4().to_string(),"mime":"image/png","data":data})).is_err());
  let snap=snapshot(&db).unwrap();restore_snapshot(&db,&snap).unwrap();assert_eq!(snapshot(&db).unwrap(),snap);
  let backup=store::backup_data(&db).unwrap();let restored=Db::open(std::path::Path::new(":memory:")).unwrap();store::init(&restored).unwrap();store::run(&restored,"restore",&backup).unwrap();
  assert_eq!(run(&restored,"shared_note_images",&json!({"id":note["id"]})).unwrap()[0],image);
  let detached=run(&db,"shared_note_unlink",&json!({"id":note["id"],"revision":note["revision"],"sense_id":senses[0]})).unwrap();
  assert_eq!(run(&db,"shared_note_images",&json!({"id":note["id"]})).unwrap()[0],image);
  run(&db,"shared_note_delete",&json!({"id":note["id"],"revision":detached["revision"],"confirm":true})).unwrap();assert_eq!(db.one("SELECT count(*) AS n FROM shared_note_images",&[]).unwrap()["n"],0);
  let mut legacy=backup;legacy["version"]=json!(17);legacy.as_object_mut().unwrap().remove("shared_note_images");let old=Db::open(std::path::Path::new(":memory:")).unwrap();store::init(&old).unwrap();store::run(&old,"restore",&legacy).unwrap();
 }
 #[test]fn image_attachments_reject_active_formats_and_invalid_data(){
  for(mime,bytes)in[("image/svg+xml",b"<svg></svg>".as_slice()),("image/png",b"<html>".as_slice()),("image/jpeg",b"GIF89a".as_slice())]{assert!(image_fields(&json!({"mime":mime,"data":STANDARD.encode(bytes)})).is_err());}
  assert!(image_fields(&json!({"mime":"image/png","data":"not base64"})).is_err());
  assert!(image_fields(&json!({"mime":"image/png","data":"a".repeat(14_000_001)})).is_err());
 }
 #[test]fn markdown_links_only_open_websites_or_email(){
  for value in ["https://example.com/a?q=b#part","http://example.com","mailto:hello@example.com"]{assert!(checked_link(value).is_ok());}
  for value in ["javascript:alert(1)","file:///etc/passwd","data:text/html,test","https://user:password@example.com","mailto:","/local/path"]{assert!(checked_link(value).is_err());}
 }
 fn fixture()->(Db,Vec<V>){let db=Db::open(std::path::Path::new(":memory:")).unwrap();store::init(&db).unwrap();let doc=store::import(&db,"Notes.txt","txt","alpha beta gamma").unwrap();let mut senses=Vec::new();for(lemma,start,end)in[("alpha",0,5),("beta",6,10),("gamma",11,16)]{let mark=store::run(&db,"annotate",&json!({"document_id":doc,"start":start,"end":end,"lemma":lemma,"meaning":lemma,"ungrouped_capture":true})).unwrap();senses.push(db.one("SELECT sense_id FROM occurrences WHERE id=?1",&[mark]).unwrap()["sense_id"].clone());}(db,senses)}
 fn create(db:&Db,sense:&V)->V{run(db,"shared_note_create",&json!({"sense_id":sense})).unwrap()}
 fn link(db:&Db,note:&V,target:&V)->V{run(db,"shared_note_link",&json!({"id":note["id"],"revision":note["revision"],"target_id":target})).unwrap()}
 #[test]fn shared_body_and_independent_unlink_delete_are_consistent(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);
  assert!(run(&db,"shared_note_unlink",&json!({"id":note["id"],"revision":note["revision"],"sense_id":senses[0]})).is_err());
  let linked=link(&db,&note,&senses[1]);let saved=run(&db,"shared_note_save",&json!({"id":note["id"],"revision":linked["revision"],"body":"比较这两个词。\n第二段。"})).unwrap();
  assert_eq!(run(&db,"shared_notes_list",&json!({"sense_id":senses[1]})).unwrap()[0]["body"],saved["body"]);
  assert!(run(&db,"shared_note_save",&json!({"id":note["id"],"revision":note["revision"],"body":"不能覆盖新版"})).is_err());
  let detached=run(&db,"shared_note_unlink",&json!({"id":note["id"],"revision":saved["revision"],"sense_id":senses[0]})).unwrap();
  assert!(run(&db,"shared_notes_list",&json!({"sense_id":senses[0]})).unwrap().as_array().unwrap().is_empty());
  assert_eq!(detached["body"],saved["body"]);assert_eq!(detached["members"].as_array().unwrap().len(),1);
  assert!(run(&db,"shared_note_delete",&json!({"id":note["id"],"revision":detached["revision"]})).is_err());
  run(&db,"shared_note_delete",&json!({"id":note["id"],"revision":detached["revision"],"confirm":true})).unwrap();
  assert!(run(&db,"shared_notes_list",&json!({"sense_id":senses[1]})).unwrap().as_array().unwrap().is_empty());
 }
 #[test]fn backups_and_sense_merges_keep_one_shared_note(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);let note=link(&db,&note,&senses[1]);let note=run(&db,"shared_note_save",&json!({"id":note["id"],"revision":note["revision"],"body":"  保留空格与\n换行  "})).unwrap();
  let backup=store::backup_data(&db).unwrap();assert_eq!(backup["version"],18);let restored=Db::open(std::path::Path::new(":memory:")).unwrap();store::init(&restored).unwrap();store::run(&restored,"restore",&backup).unwrap();assert_eq!(run(&restored,"shared_notes_list",&json!({"sense_id":senses[0]})).unwrap()[0],note);
  let mut old=backup;old["version"]=json!(16);old.as_object_mut().unwrap().remove("shared_notes");old.as_object_mut().unwrap().remove("shared_note_members");let legacy=Db::open(std::path::Path::new(":memory:")).unwrap();store::init(&legacy).unwrap();store::run(&legacy,"restore",&old).unwrap();assert!(run(&legacy,"shared_notes_list",&json!({"sense_id":senses[0]})).unwrap().as_array().unwrap().is_empty());
  let expression=db.one("SELECT expression_id FROM senses WHERE id=?1",&[senses[0].clone()]).unwrap()["expression_id"].clone();db.write("UPDATE senses SET expression_id=?1 WHERE id=?2",&[expression,senses[1].clone()]).unwrap();
  store::run(&db,"sense_merge",&json!({"source":senses[0],"target":senses[1],"meaning":"合并释义"})).unwrap();
  let result=run(&db,"shared_notes_list",&json!({"sense_id":senses[1]})).unwrap();assert_eq!(result.as_array().unwrap().len(),1);assert_eq!(result[0]["body"],note["body"]);assert_eq!(result[0]["members"].as_array().unwrap().len(),1);
  store::run(&db,"sense_delete",&json!({"id":senses[1]})).unwrap();assert_eq!(db.one("SELECT count(*) AS n FROM shared_notes",&[]).unwrap()["n"],0);
 }
 #[test]fn deleting_the_last_highlight_keeps_an_entry_with_personal_notes(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);let mark=db.one("SELECT id,document_id FROM occurrences WHERE sense_id=?1",&[senses[0].clone()]).unwrap();
  assert_eq!(store::run(&db,"mark_delete",&json!({"id":mark["id"],"document_id":mark["document_id"]})).unwrap(),false);
  assert_eq!(run(&db,"shared_notes_list",&json!({"sense_id":senses[0]})).unwrap()[0]["id"],note["id"]);
 }
 #[test]fn invalid_links_and_oversize_notes_do_not_change_the_saved_record(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);
  assert!(run(&db,"shared_note_link",&json!({"id":note["id"],"revision":note["revision"],"target_id":Uuid::new_v4().to_string()})).is_err());
  for body in ["x".repeat(20001),"bad\0text".into()]{assert!(run(&db,"shared_note_save",&json!({"id":note["id"],"revision":note["revision"],"body":body})).is_err());}
  assert_eq!(run(&db,"shared_notes_list",&json!({"sense_id":senses[0]})).unwrap()[0],note);
 }
 #[test]fn undo_will_not_overwrite_notes_edited_after_a_group_change(){
  let(db,senses)=fixture();let note=create(&db,&senses[0]);let group=db.one("SELECT group_id FROM senses WHERE id=?1",&[senses[0].clone()]).unwrap()["group_id"].clone();let target=store::run(&db,"group_save",&json!({"name":"New group"})).unwrap();
  store::run(&db,"merge",&json!({"source":group,"target":target})).unwrap();store::run(&db,"undo",&json!({})).unwrap();
  store::run(&db,"merge",&json!({"source":group,"target":target})).unwrap();let current=get(&db,&note["id"]).unwrap();run(&db,"shared_note_save",&json!({"id":note["id"],"revision":current["revision"],"body":"新的用户笔记"})).unwrap();assert!(store::run(&db,"undo",&json!({})).is_err());assert_eq!(get(&db,&note["id"]).unwrap()["body"],"新的用户笔记");
 }
}
