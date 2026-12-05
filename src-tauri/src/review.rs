//! Cloze reviews. Memory updates use the published FSRS-4 17-parameter model.
//! Reference: https://github.com/open-spaced-repetition/fsrs4anki/blob/v4.5.0/fsrs4anki_scheduler.js
//! Same-day relearning is a separate 10-minute step; it cannot inflate long-term stability.
use crate::{
    sqlite::{Db, Result},
    store,
};
use serde_json::{json, Value as V};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;
const DAY: f64 = 86400.;
const W: [f64; 17] = [
    0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29,
    2.61,
];
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn init(db: &Db) -> Result<()> {
    db.batch("CREATE TABLE IF NOT EXISTS review_cards(
 sense_id TEXT PRIMARY KEY REFERENCES senses(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),due INTEGER NOT NULL DEFAULT 0,
 stability REAL NOT NULL DEFAULT 0,difficulty REAL NOT NULL DEFAULT 0,last_review INTEGER NOT NULL DEFAULT 0,
 reps INTEGER NOT NULL DEFAULT 0,lapses INTEGER NOT NULL DEFAULT 0,last_occurrence TEXT);
 CREATE INDEX IF NOT EXISTS review_due ON review_cards(enabled,due);
 CREATE TABLE IF NOT EXISTS review_attempts(
 id TEXT PRIMARY KEY,sense_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 occurrence_id TEXT NOT NULL,started INTEGER NOT NULL,finished INTEGER,
 prompt TEXT NOT NULL,answer TEXT NOT NULL,meaning TEXT NOT NULL,context_meaning TEXT NOT NULL,
 draft TEXT NOT NULL DEFAULT '',first_answer TEXT,hints INTEGER NOT NULL DEFAULT 0,
 revealed INTEGER NOT NULL DEFAULT 0,verdict TEXT,judgment TEXT,rating INTEGER,
 override TEXT,elapsed_ms INTEGER NOT NULL DEFAULT 0,due_before INTEGER,due_after INTEGER);
 CREATE INDEX IF NOT EXISTS review_history ON review_attempts(sense_id,started);
 CREATE TABLE IF NOT EXISTS review_judgments(
 cache_key TEXT PRIMARY KEY,result TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS review_settings(id INTEGER PRIMARY KEY CHECK(id=1),auto_enabled INTEGER NOT NULL CHECK(auto_enabled IN(0,1)),min_links INTEGER NOT NULL CHECK(min_links BETWEEN 1 AND 100000),daily_new_limit INTEGER NOT NULL DEFAULT 10 CHECK(daily_new_limit BETWEEN 0 AND 1000));
 INSERT OR IGNORE INTO review_settings(id,auto_enabled,min_links) VALUES(1,1,3);")?;
    if !db
        .query("PRAGMA table_info(review_settings)", &[])?
        .iter()
        .any(|r| r["name"] == "daily_new_limit")
    {
        db.batch("ALTER TABLE review_settings ADD COLUMN daily_new_limit INTEGER NOT NULL DEFAULT 10 CHECK(daily_new_limit BETWEEN 0 AND 1000)")?;
    }
    Ok(())
}
pub fn normalize(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
fn cloze(context: &str, surface: &str) -> Option<String> {
    let (a, rest) = context.split_once('⟦')?;
    let (word, b) = rest.split_once('⟧')?;
    if word != surface || a.contains('⟧') || b.contains(['⟦', '⟧']) {
        return None;
    }
    Some(format!("{a}＿＿＿＿{b}"))
}
fn attempt(db: &Db, p: &V) -> Result<V> {
    db.one(
        "SELECT * FROM review_attempts WHERE id=?1",
        &[json!(store::field(p, "id", 36, true)?)],
    )
}
fn eligible(db: &Db, sense: &V) -> Result<Vec<V>> {
    Ok(db.query("SELECT o.id,o.context,o.surface,coalesce(o.context_meaning,'') AS context_meaning,d.title FROM occurrences o JOIN documents d ON d.id=o.document_id WHERE o.sense_id=?1 ORDER BY o.rowid",&[sense.clone()])?.into_iter().filter(|r|cloze(r["context"].as_str().unwrap_or_default(),r["surface"].as_str().unwrap_or_default()).is_some()).collect())
}
fn answer_pronunciation(db:&Db,p:&V,prefetch:bool)->Result<V>{
    let a=attempt(db,p)?;
    if !prefetch&&!a["verdict"].is_string(){return Err("查看答案后才能朗读".into());}
    let rows=db.query("SELECT surface,learning FROM occurrences WHERE id=?1",&[a["occurrence_id"].clone()])?;
    let pos=rows.first().filter(|row|row["surface"]==a["answer"]).and_then(|row|row["learning"].as_str()).and_then(|value|serde_json::from_str::<V>(value).ok()).map(|value|value["part_of_speech"].clone()).unwrap_or(V::Null);
    Ok(json!({"word":a["answer"],"context":a["prompt"].as_str().unwrap_or_default().replacen("＿＿＿＿",a["answer"].as_str().unwrap_or_default(),1),"pos":pos}))
}
fn public(a: &V) -> V {
    let mut out = json!({"id":a["id"],"sense_id":a["sense_id"],"prompt":a["prompt"],"draft":a["draft"],"hints":a["hints"],"started":a["started"]});
    if a["hints"].as_i64().unwrap_or(0) >= 1 {
        out["hint_meaning"] = a["context_meaning"].clone();
    }
    if a["hints"].as_i64().unwrap_or(0) >= 2 {
        out["hint_first"] = json!(a["answer"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .next()
            .map(|c| c.to_string())
            .unwrap_or_default());
    }
    if a["verdict"].is_string() {
        out["verdict"] = a["verdict"].clone();
        out["answer"] = a["answer"].clone();
        out["meaning"] = a["meaning"].clone();
        out["context_meaning"] = a["context_meaning"].clone();
        out["first_answer"] = a["first_answer"].clone();
        out["revealed"] = a["revealed"].clone();
        out["judgment"] =
            serde_json::from_str(a["judgment"].as_str().unwrap_or("null")).unwrap_or(V::Null);
    }
    if a["first_answer"].is_string() && a["verdict"].is_null() {
        out["pending"] = json!(true);
        out["draft"] = a["first_answer"].clone();
    }
    out
}
fn day_start(p: &V, t: i64) -> i64 {
    let offset = p["timezone_offset"].as_i64().unwrap_or(0).clamp(-840, 840) * 60;
    ((t - offset).div_euclid(86400)) * 86400 + offset
}
pub fn dashboard(db: &Db, p: &V) -> Result<V> {
    sync_auto(db, None)?;
    let t = now();
    let start = day_start(p, t);
    let stats=db.one("SELECT count(*) AS total,sum(CASE WHEN enabled=1 THEN 1 ELSE 0 END) AS active,sum(CASE WHEN enabled=1 AND due<=?1 AND reps>0 THEN 1 ELSE 0 END) AS due,sum(CASE WHEN enabled=1 AND reps=0 THEN 1 ELSE 0 END) AS new FROM review_cards",&[json!(t)])?;
    let today=db.one("SELECT count(*) AS completed,sum(CASE WHEN rating>=2 THEN 1 ELSE 0 END) AS recalled,count(DISTINCT CASE WHEN due_before=0 THEN sense_id END) AS new_completed FROM review_attempts WHERE finished>=?1 AND rating IS NOT NULL",&[json!(start)])?;
    let rows=db.query("SELECT c.*,e.lemma,s.meaning FROM review_cards c JOIN senses s ON s.id=c.sense_id JOIN expressions e ON e.id=s.expression_id ORDER BY enabled DESC,due,e.lemma",&[])?;
    Ok(
        json!({"stats":stats,"today":today,"cards":rows,"retention":0.9,"daily_new_limit":settings(db)?["daily_new_limit"],"auto_settings":settings(db)?,"auto_preview":preview(db,&json!({"min_links":settings(db)?["min_links"]}))?}),
    )
}
pub fn enroll(db: &Db, p: &V) -> Result<V> {
    let ids: Vec<V> = if p["all"] == true {
        db.query("SELECT DISTINCT sense_id AS id FROM occurrences", &[])?
            .into_iter()
            .map(|r| r["id"].clone())
            .collect()
    } else {
        vec![json!(store::field(p, "sense_id", 36, true)?)]
    };
    let mut count = 0;
    for id in ids {
        if eligible(db, &id)?.is_empty() {
            continue;
        }
        db.query("INSERT INTO review_cards(sense_id) VALUES(?1) ON CONFLICT(sense_id) DO UPDATE SET enabled=1",&[id])?;
        count += 1;
    }
    if count == 0 && p["all"] != true {
        return Err("这个义项没有可挖空的原文链接，请先在原文中收录".into());
    }
    Ok(json!({"count":count}))
}
pub fn enable(db: &Db, p: &V) -> Result<V> {
    let key = store::field(p, "sense_id", 36, true)?;
    let enabled = p["enabled"].as_bool().ok_or("复习状态无效")?;
    db.write(
        "UPDATE review_cards SET enabled=?2 WHERE sense_id=?1",
        &[json!(key), json!(i32::from(enabled))],
    )?;
    // An abandoned question is not a memory failure. Preserve it as an unrated history entry.
    if !enabled {
        db.query("UPDATE review_attempts SET finished=?2,override='paused' WHERE sense_id=?1 AND finished IS NULL",&[json!(key),json!(now())])?;
    }
    Ok(json!({}))
}
pub fn next(db: &Db, p: &V) -> Result<V> {
    sync_auto(db, None)?;
    let t = now();
    if let Some(mut a)=db.query("SELECT a.* FROM review_attempts a JOIN review_cards c ON c.sense_id=a.sense_id WHERE a.finished IS NULL AND c.enabled=1 ORDER BY a.started LIMIT 1",&[])?.pop(){
        if a["first_answer"].is_null(){if let Ok(excerpt)=store::review_excerpt(db,&a["occurrence_id"]){if let Some(prompt)=cloze(&excerpt,a["answer"].as_str().unwrap_or_default()){
            db.query("UPDATE review_attempts SET prompt=?2 WHERE id=?1",&[a["id"].clone(),json!(prompt)])?;a["prompt"]=json!(prompt);
        }}}return Ok(public(&a));}
    let used=db.one("SELECT count(DISTINCT sense_id) AS n FROM review_attempts WHERE finished>=?1 AND due_before=0 AND rating IS NOT NULL",&[json!(day_start(p,t))])?["n"].as_i64().unwrap_or(0);
    let cards=db.query("SELECT c.*,s.meaning,e.lemma FROM review_cards c JOIN senses s ON s.id=c.sense_id JOIN expressions e ON e.id=s.expression_id WHERE c.enabled=1 AND c.due<=?1 AND (c.reps>0 OR ?2<?3) ORDER BY CASE WHEN c.reps>0 THEN 0 ELSE 1 END,c.due,e.lemma",&[json!(t),json!(used),settings(db)?["daily_new_limit"].clone()])?;
    for c in cards {
        let mut links = eligible(db, &c["sense_id"])?;
        if links.is_empty() {
            continue;
        }
        let previous = links.iter().position(|r| r["id"] == c["last_occurrence"]);
        let index = previous.map_or(0, |n| (n + 1) % links.len());
        let link = links.swap_remove(index);
        let id = Uuid::new_v4().to_string();
        let prompt = cloze(
            &store::review_excerpt(db, &link["id"])?,
            link["surface"].as_str().unwrap(),
        )
        .unwrap();
        db.write("INSERT INTO review_attempts(id,sense_id,occurrence_id,started,prompt,answer,meaning,context_meaning,due_before) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",&[json!(id),c["sense_id"].clone(),link["id"].clone(),json!(t),json!(prompt),link["surface"].clone(),c["meaning"].clone(),link["context_meaning"].clone(),c["due"].clone()])?;
        return Ok(public(&attempt(db, &json!({"id":id}))?));
    }
    Ok(V::Null)
}
pub fn draft(db: &Db, p: &V) -> Result<V> {
    db.query("UPDATE review_attempts SET draft=?2 WHERE id=?1 AND first_answer IS NULL AND finished IS NULL",&[json!(store::field(p,"id",36,true)?),json!(store::field(p,"answer",240,false)?)])?;
    Ok(json!({}))
}
pub fn hint(db: &Db, p: &V) -> Result<V> {
    let a = attempt(db, p)?;
    if a["finished"].is_number() || a["first_answer"].is_string() {
        return Err("本题已经提交".into());
    }
    db.write(
        "UPDATE review_attempts SET hints=min(hints+1,2) WHERE id=?1",
        &[a["id"].clone()],
    )?;
    Ok(public(&attempt(db, p)?))
}
// Persist the first answer before any network request, so failed AI calls can be retried safely.
pub fn prepare(db: &Db, p: &V) -> Result<V> {
    let a = attempt(db, p)?;
    if a["finished"].is_number() {
        return Err("本题已经完成".into());
    }
    if a["verdict"].is_string() {
        return Ok(public(&a));
    }
    if a["first_answer"].is_string() && p["reveal"] == true {
        db.write(
            "UPDATE review_attempts SET revealed=1,verdict='revealed' WHERE id=?1",
            &[a["id"].clone()],
        )?;
    }
    if a["first_answer"].is_null() {
        let answer = store::field(p, "answer", 240, p["reveal"] != true)?;
        let verdict = if p["reveal"] == true {
            Some("revealed")
        } else if normalize(answer) == normalize(a["answer"].as_str().unwrap()) {
            Some("exact")
        } else {
            None
        };
        db.write("UPDATE review_attempts SET first_answer=?2,draft=?2,revealed=?3,verdict=?4,elapsed_ms=?5 WHERE id=?1",&[a["id"].clone(),json!(answer),json!(i32::from(p["reveal"]==true)),json!(verdict),json!(p["elapsed_ms"].as_i64().unwrap_or(0).clamp(0,86400000))])?;
    }
    Ok(public(&attempt(db, p)?))
}
pub fn judge_input(db: &Db, p: &V) -> Result<V> {
    let a = attempt(db, p)?;
    if !a["first_answer"].is_string() || a["finished"].is_number() {
        return Err("本题尚未提交或已经完成".into());
    }
    Ok(
        json!({"sentence":a["prompt"],"reference_answer":a["answer"],"reference_meaning":a["meaning"],"context_meaning":a["context_meaning"],"learner_answer":a["first_answer"]}),
    )
}
fn cache_key(p: &V, input: &V) -> String {
    json!([
        "review-judge-v1",
        p["language"],
        p["explanation_language"],
        input
    ])
    .to_string()
}
pub fn cached(db: &Db, p: &V, input: &V) -> Result<Option<V>> {
    Ok(db
        .query(
            "SELECT result FROM review_judgments WHERE cache_key=?1",
            &[json!(cache_key(p, input))],
        )?
        .first()
        .and_then(|r| serde_json::from_str(r["result"].as_str()?).ok()))
}
pub fn judged(db: &Db, p: &V, input: &V, result: &V, cached: bool) -> Result<V> {
    let a = attempt(db, p)?;
    if a["finished"].is_number() {
        return Err("本题已结束".into());
    }
    if a["verdict"].is_string() {
        return Ok(public(&a));
    }
    let status = result["status"]
        .as_str()
        .filter(|s| ["accepted", "changed", "incorrect"].contains(s))
        .ok_or("AI 判定格式无效")?;
    store::field(result, "explanation", 1800, true)?;
    db.query(
        "INSERT OR REPLACE INTO review_judgments VALUES(?1,?2)",
        &[json!(cache_key(p, input)), json!(result.to_string())],
    )?;
    let mut log = result.clone();
    log["cached"] = json!(cached);
    if cached {
        log["usage"] = V::Null;
    }
    db.write(
        "UPDATE review_attempts SET verdict=?2,judgment=?3 WHERE id=?1",
        &[a["id"].clone(), json!(status), json!(log.to_string())],
    )?;
    Ok(public(&attempt(db, p)?))
}
fn schedule(s: f64, d: f64, elapsed: f64, rating: usize) -> (f64, f64, i64) {
    let (ns, nd) = if s <= 0. {
        (
            W[rating - 1],
            (W[4] - W[5] * (rating as f64 - 3.)).clamp(1., 10.),
        )
    } else {
        let nd = (W[7] * W[4] + (1. - W[7]) * (d - W[6] * (rating as f64 - 3.))).clamp(1., 10.);
        let r = (1. + elapsed / (9. * s)).powf(-1.);
        let ns = if rating == 1 {
            (W[11] * nd.powf(-W[12]) * ((s + 1.).powf(W[13]) - 1.) * ((1. - r) * W[14]).exp())
                .min(s)
        } else {
            s * (1.
                + W[8].exp()
                    * (11. - nd)
                    * s.powf(-W[9])
                    * (((1. - r) * W[10]).exp() - 1.)
                    * if rating == 2 {
                        W[15]
                    } else if rating == 4 {
                        W[16]
                    } else {
                        1.
                    })
        };
        (if elapsed < 1. && rating > 1 { s } else { ns }, nd)
    };
    let ns = ns.clamp(0.1, 36500.);
    let seconds = if rating == 1 {
        600
    } else {
        (ns.round().clamp(1., 36500.) * DAY) as i64
    };
    (ns, nd, seconds)
}
pub fn finish(db: &Db, p: &V) -> Result<V> {
    let a = attempt(db, p)?;
    if a["finished"].is_number() {
        return Ok(json!({"due":a["due_after"],"already_saved":true}));
    }
    let verdict = a["verdict"].as_str().ok_or("请先提交答案")?;
    let override_value = p["override"]
        .as_str()
        .filter(|s| ["accept", "reject"].contains(s));
    let accepted =
        override_value.map_or(["exact", "accepted"].contains(&verdict), |v| v == "accept");
    let recalled = verdict == "exact"
        || (accepted && p["remembered"].as_bool().ok_or("请选择是否想起原词")?);
    let requested = p["rating"].as_u64().unwrap_or(3);
    if !(2..=4).contains(&requested) {
        return Err("复习评分无效".into());
    }
    let rating =
        if !accepted || !recalled || a["hints"].as_i64().unwrap_or(0) > 0 || a["revealed"] == 1 {
            1
        } else {
            requested as usize
        };
    if override_value.is_some() {
        let input = judge_input(db, p)?;
        db.query(
            "DELETE FROM review_judgments WHERE cache_key=?1",
            &[json!(cache_key(p, &input))],
        )?;
    }
    let card = db.one(
        "SELECT * FROM review_cards WHERE sense_id=?1 AND enabled=1",
        &[a["sense_id"].clone()],
    )?;
    let t = now();
    let last = card["last_review"].as_i64().unwrap_or(0);
    let (s, d, interval) = schedule(
        card["stability"].as_f64().unwrap_or(0.),
        card["difficulty"].as_f64().unwrap_or(0.),
        ((t - last).max(0) as f64) / DAY,
        rating,
    );
    let due = t + interval;
    db.write("UPDATE review_cards SET stability=?2,difficulty=?3,due=?4,last_review=?5,reps=reps+1,lapses=lapses+?6,last_occurrence=?7 WHERE sense_id=?1",&[a["sense_id"].clone(),json!(s),json!(d),json!(due),json!(t),json!(i32::from(rating==1)),a["occurrence_id"].clone()])?;
    db.write(
        "UPDATE review_attempts SET finished=?2,rating=?3,override=?4,due_after=?5 WHERE id=?1",
        &[
            a["id"].clone(),
            json!(t),
            json!(rating),
            json!(override_value),
            json!(due),
        ],
    )?;
    Ok(json!({"due":due,"rating":rating}))
}
pub fn history(db: &Db, p: &V) -> Result<V> {
    Ok(json!(db.query(
        "SELECT * FROM review_attempts WHERE sense_id=?1 ORDER BY started DESC LIMIT 100",
        &[json!(store::field(p, "sense_id", 36, true)?)]
    )?))
}
pub fn run(db: &Db, op: &str, p: &V) -> Result<V> {
    match op {
        "review_dashboard" => db.transaction(|| dashboard(db, p)),
        "review_auto_preview" => preview(db, p),
        "review_history" => history(db, p),
        "review_answer_pronunciation" => answer_pronunciation(db,p,false),
        "review_answer_audio_input" => answer_pronunciation(db,p,true),
        _ => db.transaction(|| match op {
            "review_auto_save" => save_settings(db, p),
            "review_daily_save" => save_daily(db, p),
            "review_enroll" => enroll(db, p),
            "review_enable" => enable(db, p),
            "review_next" => next(db, p),
            "review_draft" => draft(db, p),
            "review_hint" => hint(db, p),
            "review_prepare" => prepare(db, p),
            "review_finish" => finish(db, p),
            _ => Err("未知复习操作".into()),
        }),
    }
}

pub fn backup_field(table: &str, col: &str, row: &V) -> Result<V> {
    let v = &row[col];
    if table == "review_settings" {
        let valid = match col {
            "id" => v == 1,
            "auto_enabled" => v.as_i64().is_some_and(|n| [0, 1].contains(&n)),
            "min_links" => v.as_i64().is_some_and(|n| (1..=100000).contains(&n)),
            "daily_new_limit" => v.as_i64().is_some_and(|n| (0..=1000).contains(&n)),
            _ => false,
        };
        return if valid {
            Ok(v.clone())
        } else {
            Err("自动复习设置无效".into())
        };
    }
    if matches!(col, "stability" | "difficulty") {
        return v
            .as_f64()
            .filter(|n| n.is_finite() && *n >= 0. && *n <= 36500.)
            .map(|_| v.clone())
            .ok_or("复习记忆参数无效".into());
    }
    if matches!(
        col,
        "enabled"
            | "hints"
            | "revealed"
            | "due"
            | "last_review"
            | "reps"
            | "lapses"
            | "started"
            | "finished"
            | "rating"
            | "elapsed_ms"
            | "due_before"
            | "due_after"
    ) {
        if v.is_null() && matches!(col, "finished" | "rating" | "due_before" | "due_after") {
            return Ok(V::Null);
        }
        let max = match col {
            "enabled" | "revealed" => 1,
            "hints" => 2,
            "rating" => 4,
            _ => i64::MAX,
        };
        return v
            .as_i64()
            .filter(|n| *n >= 0 && *n <= max)
            .map(|_| v.clone())
            .ok_or("复习记录数值无效".into());
    }
    if v.is_null()
        && matches!(
            col,
            "last_occurrence" | "first_answer" | "verdict" | "judgment" | "override"
        )
    {
        return Ok(V::Null);
    }
    if col == "id" || col.ends_with("_id") || col == "last_occurrence" {
        let s = store::field(row, col, 36, true)?;
        Uuid::parse_str(s).map_err(|_| "复习编号无效")?;
        return Ok(json!(s));
    }
    let max = if table == "review_judgments" {
        24000
    } else {
        12000
    };
    Ok(json!(store::field(row, col, max, false)?))
}

pub const TABLES: &[(&str, &[&str])] = &[
    (
        "review_cards",
        &[
            "sense_id",
            "enabled",
            "due",
            "stability",
            "difficulty",
            "last_review",
            "reps",
            "lapses",
            "last_occurrence",
        ],
    ),
    (
        "review_attempts",
        &[
            "id",
            "sense_id",
            "occurrence_id",
            "started",
            "finished",
            "prompt",
            "answer",
            "meaning",
            "context_meaning",
            "draft",
            "first_answer",
            "hints",
            "revealed",
            "verdict",
            "judgment",
            "rating",
            "override",
            "elapsed_ms",
            "due_before",
            "due_after",
        ],
    ),
];
pub fn snapshot(db: &Db, out: &mut V) -> Result<()> {
    for (table, _) in TABLES {
        out[*table] = json!(db.query(&format!("SELECT * FROM {table}"), &[])?);
    }
    Ok(())
}
pub fn restore_snapshot(db: &Db, data: &V) -> Result<()> {
    for (table, columns) in TABLES {
        for row in data[*table].as_array().into_iter().flatten() {
            let placeholders = vec!["?"; columns.len()].join(",");
            let args: Vec<V> = columns.iter().map(|c| row[*c].clone()).collect();
            // Preserve progress made since the library edit; only restore records removed by that edit.
            db.query(
                &format!(
                    "INSERT OR IGNORE INTO {table}({}) VALUES({placeholders})",
                    columns.join(",")
                ),
                &args,
            )?;
        }
    }
    Ok(())
}
pub fn merge(db: &Db, source: &V, target: &V) -> Result<()> {
    db.query("INSERT OR IGNORE INTO review_cards SELECT ?2,enabled,due,stability,difficulty,last_review,reps,lapses,last_occurrence FROM review_cards WHERE sense_id=?1",&[source.clone(),target.clone()])?;
    db.query("UPDATE review_cards SET due=min(due,coalesce((SELECT due FROM review_cards WHERE sense_id=?1),due)),enabled=max(enabled,coalesce((SELECT enabled FROM review_cards WHERE sense_id=?1),enabled)) WHERE sense_id=?2",&[source.clone(),target.clone()])?;
    db.query(
        "UPDATE review_attempts SET sense_id=?2 WHERE sense_id=?1",
        &[source.clone(), target.clone()],
    )?;
    db.query(
        "DELETE FROM review_cards WHERE sense_id=?1",
        &[source.clone()],
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Db, V) {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&db).unwrap();
        let doc =
            store::import(&db, "Test", "txt", "They went home. Later they went away.").unwrap();
        let mark=store::run(&db,"annotate",&json!({"document_id":doc,"start":5,"end":9,"lemma":"go","meaning":"去；前往","context_meaning":"去了","ungrouped_capture":true})).unwrap();
        let sense = db
            .one("SELECT sense_id FROM occurrences WHERE id=?1", &[mark])
            .unwrap()["sense_id"]
            .clone();
        store::run(
            &db,
            "annotate",
            &json!({"document_id":doc,"start":27,"end":31,"sense_id":sense}),
        )
        .unwrap();
        run(&db, "review_enroll", &json!({"sense_id":sense})).unwrap();
        (db, sense)
    }
    fn start(db: &Db) -> V {
        run(db, "review_next", &json!({})).unwrap()
    }
    #[test]
    fn answer_pronunciation_uses_revealed_surface_and_contextual_pos(){
        let (db,_)=fixture();let q=start(&db);let a=attempt(&db,&q).unwrap();
        assert!(run(&db,"review_answer_pronunciation",&q).is_err());
        assert_eq!(run(&db,"review_answer_audio_input",&q).unwrap()["word"],"went");assert!(q["answer"].is_null());
        db.write("UPDATE occurrences SET learning=?1 WHERE id=?2",&[json!(json!({"entry_part_of_speech":"动词","part_of_speech":"动词（过去式）"}).to_string()),a["occurrence_id"].clone()]).unwrap();
        run(&db,"review_prepare",&json!({"id":q["id"],"reveal":true})).unwrap();
        let input=run(&db,"review_answer_pronunciation",&q).unwrap();
        assert_eq!(input["word"],"went");assert_eq!(input["pos"],"动词（过去式）");
        assert!(input["context"].as_str().unwrap().contains("went"));assert!(!input["context"].as_str().unwrap().contains("＿＿＿＿"));
        db.write("UPDATE occurrences SET surface='go' WHERE id=?1",&[a["occurrence_id"].clone()]).unwrap();
        let saved=run(&db,"review_answer_pronunciation",&q).unwrap();assert_eq!(saved["word"],"went");assert!(saved["pos"].is_null());
    }

    #[test]
    fn exact_resume_hints_and_idempotent_finish() {
        let (db, sense) = fixture();
        let q = start(&db);
        assert!(!q["prompt"].as_str().unwrap().contains("⟦"));
        assert!(q["answer"].is_null());
        let id = q["id"].clone();
        run(&db, "review_draft", &json!({"id":id,"answer":"went"})).unwrap();
        assert_eq!(start(&db)["draft"], "went");
        let done = run(
            &db,
            "review_prepare",
            &json!({"id":id,"answer":"  WENT  ","elapsed_ms":1000}),
        )
        .unwrap();
        assert_eq!(done["verdict"], "exact");
        let r = run(&db, "review_finish", &json!({"id":id,"rating":3})).unwrap();
        assert!(r["due"].as_i64().unwrap() >= now() + 86400);
        run(&db, "review_finish", &json!({"id":id,"rating":3})).unwrap();
        assert_eq!(
            db.one("SELECT reps FROM review_cards", &[]).unwrap()["reps"],
            1
        );
        db.write("UPDATE review_cards SET due=0 WHERE sense_id=?1", &[sense])
            .unwrap();
        let q2 = start(&db);
        let a1 = attempt(&db, &json!({"id":id})).unwrap();
        let a2 = attempt(&db, &q2).unwrap();
        assert_ne!(a1["occurrence_id"], a2["occurrence_id"]);
        let hinted = run(&db, "review_hint", &q2).unwrap();
        assert!(hinted["answer"].is_null());
        run(
            &db,
            "review_prepare",
            &json!({"id":q2["id"],"answer":"went"}),
        )
        .unwrap();
        let r = run(&db, "review_finish", &json!({"id":q2["id"],"rating":4})).unwrap();
        assert_eq!(r["rating"], 1);
        assert!(r["due"].as_i64().unwrap() <= now() + 600);
    }
    #[test]
    fn alternative_retry_cache_and_memory_are_separate() {
        let (db, _) = fixture();
        let q = start(&db);
        let p = json!({"id":q["id"],"answer":"walked","language":"en","explanation_language":"zh"});
        let prepared = run(&db, "review_prepare", &p).unwrap();
        assert_eq!(prepared["pending"], true);
        run(
            &db,
            "review_prepare",
            &json!({"id":q["id"],"answer":"went"}),
        )
        .unwrap();
        let input = judge_input(&db, &p).unwrap();
        assert_eq!(input["learner_answer"], "walked");
        let result = json!({"status":"accepted","explanation":"在这里可以，强调步行。","usage":{"total_tokens":55}});
        let judged_value = judged(&db, &p, &input, &result, false).unwrap();
        assert_eq!(judged_value["verdict"], "accepted");
        assert!(cached(&db, &p, &input).unwrap().is_some());
        let mut other = p.clone();
        other["explanation_language"] = json!("en");
        assert!(cached(&db, &other, &input).unwrap().is_none());
        let r = run(
            &db,
            "review_finish",
            &json!({"id":q["id"],"rating":3,"remembered":false}),
        )
        .unwrap();
        assert_eq!(r["rating"], 1);
    }
    #[test]
    fn model_intervals_and_same_day_relearning() {
        let (s, d, i) = schedule(0., 0., 0., 3);
        assert_eq!(s, 2.4);
        assert_eq!(d, 4.93);
        assert_eq!(i, 172800);
        let (f, _, short) = schedule(s, d, 2., 1);
        let (g, _, long) = schedule(s, d, 2., 3);
        assert!(f <= s);
        assert!(g > s);
        assert!(long > i);
        assert_eq!(short, 600);
        let (same, _, _) = schedule(s, d, 0.1, 3);
        assert_eq!(same, s);
    }
    #[test]
    fn backups_and_legacy_restore_keep_review_progress() {
        let (db, sense) = fixture();
        let q = start(&db);
        run(
            &db,
            "review_prepare",
            &json!({"id":q["id"],"answer":"went"}),
        )
        .unwrap();
        run(&db, "review_finish", &json!({"id":q["id"],"rating":3})).unwrap();
        let backup = store::backup_data(&db).unwrap();
        assert_eq!(backup["version"], 18);
        let restored = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&restored).unwrap();
        store::run(&restored, "restore", &backup).unwrap();
        assert_eq!(
            history(&restored, &json!({"sense_id":sense})).unwrap(),
            history(&db, &json!({"sense_id":sense})).unwrap()
        );
        let mut old = backup;
        old["version"] = json!(12);
        for key in ["review_cards", "review_attempts", "review_judgments"] {
            old.as_object_mut().unwrap().remove(key);
        }
        let legacy = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&legacy).unwrap();
        store::run(&legacy, "restore", &old).unwrap();
        assert_eq!(dashboard(&legacy, &json!({})).unwrap()["stats"]["total"], 0);
    }
    #[test]
    fn cloze_rejects_ambiguous_context_and_keeps_phrases() {
        assert_eq!(
            cloze("A ⟦multitude of⟧ stars.", "multitude of"),
            Some("A ＿＿＿＿ stars.".into())
        );
        assert!(cloze("A ⟦wrong⟧ star.", "right").is_none());
        assert!(cloze("A ⟦x⟧ ⟦y⟧", "x").is_none());
    }

    #[test]
    fn pause_and_failed_ai_do_not_score_memory() {
        let (db, sense) = fixture();
        let q = start(&db);
        run(
            &db,
            "review_prepare",
            &json!({"id":q["id"],"answer":"walked"}),
        )
        .unwrap();
        assert_eq!(
            db.one("SELECT reps FROM review_cards", &[]).unwrap()["reps"],
            0
        );
        run(
            &db,
            "review_enable",
            &json!({"sense_id":sense,"enabled":false}),
        )
        .unwrap();
        assert!(start(&db).is_null());
        assert!(judged(
            &db,
            &q,
            &json!({}),
            &json!({"status":"accepted","explanation":"可以"}),
            false
        )
        .is_err());
        run(
            &db,
            "review_enable",
            &json!({"sense_id":sense,"enabled":true}),
        )
        .unwrap();
        assert_ne!(start(&db)["id"], q["id"]);
        assert_eq!(
            db.one("SELECT reps FROM review_cards", &[]).unwrap()["reps"],
            0
        );
    }
    #[test]
    fn new_daily_cap_and_due_cards_have_priority() {
        let (db, sense) = fixture();
        let t = now();
        let original = db
            .one("SELECT * FROM senses WHERE id=?1", &[sense.clone()])
            .unwrap();
        for n in 0..10 {
            let key = json!(Uuid::new_v4().to_string());
            db.write(
                "INSERT INTO senses(id,expression_id,group_id,meaning) VALUES(?1,?2,?3,?4)",
                &[
                    key.clone(),
                    original["expression_id"].clone(),
                    original["group_id"].clone(),
                    json!(format!("past {n}")),
                ],
            )
            .unwrap();
            db.write("INSERT INTO review_attempts(id,sense_id,occurrence_id,started,finished,prompt,answer,meaning,context_meaning,rating,due_before) VALUES(?1,?2,'past',?3,?3,'p','a','m','c',3,0)",&[json!(Uuid::new_v4().to_string()),key,json!(t)]).unwrap();
        }
        assert!(start(&db).is_null());
        db.write("UPDATE review_cards SET reps=1 WHERE sense_id=?1", &[sense])
            .unwrap();
        assert!(start(&db).is_object());
    }
}

#[cfg(test)]
mod pending_tests {
    use super::*;
    #[test]
    fn reveal_pending_preserves_first_answer() {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        db.batch("CREATE TABLE senses(id TEXT PRIMARY KEY);INSERT INTO senses VALUES('sense');")
            .unwrap();
        init(&db).unwrap();
        db.write("INSERT INTO review_attempts(id,sense_id,occurrence_id,started,prompt,answer,meaning,context_meaning,first_answer) VALUES('attempt','sense','occurrence',0,'a blank','went','go','去了','walked')",&[]).unwrap();
        let q = run(
            &db,
            "review_prepare",
            &json!({"id":"attempt","reveal":true}),
        )
        .unwrap();
        assert_eq!(q["verdict"], "revealed");
        assert_eq!(q["first_answer"], "walked");
        assert_eq!(q["answer"], "went");
    }
}

pub fn ensure_settings(db: &Db) -> Result<()> {
    db.query(
        "INSERT OR IGNORE INTO review_settings(id,auto_enabled,min_links) VALUES(1,1,3)",
        &[],
    )
    .map(|_| ())
}
fn settings(db: &Db) -> Result<V> {
    db.one(
        "SELECT auto_enabled,min_links,daily_new_limit FROM review_settings WHERE id=1",
        &[],
    )
}
fn threshold(p: &V) -> Result<i64> {
    p["min_links"]
        .as_i64()
        .filter(|n| (1..=100000).contains(n))
        .ok_or("链接数门槛应为 1 至 100000 的整数".into())
}
fn matching(db: &Db, min: i64, only: Option<&V>) -> Result<Vec<V>> {
    db.query("SELECT o.sense_id,count(*) AS links FROM occurrences o WHERE (?2 IS NULL OR o.sense_id=?2) GROUP BY o.sense_id HAVING count(*)>=?1",&[json!(min),only.cloned().unwrap_or(V::Null)])
}
pub fn sync_auto(db: &Db, only: Option<&V>) -> Result<usize> {
    let config = settings(db)?;
    if config["auto_enabled"] != 1 {
        return Ok(0);
    }
    let mut added = 0;
    for row in matching(db, config["min_links"].as_i64().unwrap(), only)? {
        let id = &row["sense_id"];
        // Existing cards include manually paused ones. Automatic enrollment never changes them.
        if !db
            .query(
                "SELECT 1 FROM review_cards WHERE sense_id=?1",
                &[id.clone()],
            )?
            .is_empty()
            || eligible(db, id)?.is_empty()
        {
            continue;
        }
        db.query(
            "INSERT OR IGNORE INTO review_cards(sense_id) VALUES(?1)",
            &[id.clone()],
        )?;
        added += 1;
    }
    Ok(added)
}
fn preview(db: &Db, p: &V) -> Result<V> {
    let mut count = 0;
    let mut pending = 0;
    let mut paused = 0;
    for row in matching(db, threshold(p)?, None)? {
        let id = &row["sense_id"];
        if eligible(db, id)?.is_empty() {
            continue;
        }
        count += 1;
        let cards = db.query(
            "SELECT enabled FROM review_cards WHERE sense_id=?1",
            &[id.clone()],
        )?;
        if cards.is_empty() {
            pending += 1;
        } else if cards[0]["enabled"] == 0 {
            paused += 1;
        }
    }
    Ok(json!({"qualifying":count,"pending":pending,"paused":paused}))
}
fn save_settings(db: &Db, p: &V) -> Result<V> {
    let enabled = p["auto_enabled"].as_bool().ok_or("自动复习开关无效")?;
    let min = threshold(p)?;
    db.write(
        "UPDATE review_settings SET auto_enabled=?1,min_links=?2 WHERE id=1",
        &[json!(i32::from(enabled)), json!(min)],
    )?;
    let added = sync_auto(db, None)?;
    let mut result = dashboard(db, p)?;
    result["auto_added"] = json!(added);
    Ok(result)
}

#[cfg(test)]
mod auto_tests {
    use super::*;
    fn setup() -> (Db, V) {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&db).unwrap();
        let doc = store::import(&db, "One", "txt", "A word here.").unwrap();
        let mark=store::run(&db,"annotate",&json!({"document_id":doc,"start":2,"end":6,"lemma":"word","meaning":"词","ungrouped_capture":true})).unwrap();
        let sense = db
            .one("SELECT sense_id FROM occurrences WHERE id=?1", &[mark])
            .unwrap()["sense_id"]
            .clone();
        (db, sense)
    }
    fn add(db: &Db, sense: &V) {
        let doc = store::import(db, "Another", "txt", "A word here.").unwrap();
        store::run(
            db,
            "annotate",
            &json!({"document_id":doc,"start":2,"end":6,"sense_id":sense}),
        )
        .unwrap();
    }
    #[test]
    fn crossing_threshold_enrolls_once_and_respects_pause() {
        let (db, sense) = setup();
        add(&db, &sense);
        assert_eq!(dashboard(&db, &json!({})).unwrap()["stats"]["total"], 0);
        add(&db, &sense);
        assert_eq!(
            db.one("SELECT count(*) AS n FROM review_cards", &[])
                .unwrap()["n"],
            1
        );
        enable(&db, &json!({"sense_id":sense,"enabled":false})).unwrap();
        add(&db, &sense);
        let result = run(
            &db,
            "review_auto_save",
            &json!({"auto_enabled":true,"min_links":1}),
        )
        .unwrap();
        assert_eq!(result["stats"]["active"], 0);
        assert_eq!(result["auto_preview"]["paused"], 1);
        assert_eq!(sync_auto(&db, None).unwrap(), 0);
        assert_eq!(
            db.one("SELECT enabled FROM review_cards", &[]).unwrap()["enabled"],
            0
        );
    }
    #[test]
    fn existing_links_preview_toggle_and_threshold_changes() {
        let (db, sense) = setup();
        run(
            &db,
            "review_auto_save",
            &json!({"auto_enabled":false,"min_links":2}),
        )
        .unwrap();
        add(&db, &sense);
        assert_eq!(dashboard(&db, &json!({})).unwrap()["stats"]["total"], 0);
        let count = preview(&db, &json!({"min_links":2})).unwrap();
        assert_eq!(count["qualifying"], 1);
        assert_eq!(count["pending"], 1);
        let result = run(
            &db,
            "review_auto_save",
            &json!({"auto_enabled":true,"min_links":2}),
        )
        .unwrap();
        assert_eq!(result["auto_added"], 1);
        run(
            &db,
            "review_auto_save",
            &json!({"auto_enabled":false,"min_links":9}),
        )
        .unwrap();
        assert_eq!(
            db.one("SELECT enabled FROM review_cards", &[]).unwrap()["enabled"],
            1
        );
        let p = json!({"auto_enabled":true,"min_links":0});
        assert!(run(&db, "review_auto_save", &p).is_err());
        assert_eq!(settings(&db).unwrap()["min_links"], 9);
        for min in [json!(1.5), json!("3"), json!(100001)] {
            assert!(run(
                &db,
                "review_auto_save",
                &json!({"auto_enabled":true,"min_links":min})
            )
            .is_err());
        }
    }
    #[test]
    fn settings_roundtrip_and_previous_backups_keep_progress() {
        let (db, sense) = setup();
        enroll(&db, &json!({"sense_id":sense})).unwrap();
        run(
            &db,
            "review_auto_save",
            &json!({"auto_enabled":false,"min_links":7}),
        )
        .unwrap();
        let data = store::backup_data(&db).unwrap();
        assert_eq!(data["version"], 18);
        let copy = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&copy).unwrap();
        store::run(&copy, "restore", &data).unwrap();
        assert_eq!(settings(&copy).unwrap(), settings(&db).unwrap());
        let mut old = data;
        old["version"] = json!(13);
        old.as_object_mut().unwrap().remove("review_settings");
        let legacy = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&legacy).unwrap();
        store::run(&legacy, "restore", &old).unwrap();
        assert_eq!(
            settings(&legacy).unwrap(),
            json!({"auto_enabled":1,"min_links":3,"daily_new_limit":10})
        );
        assert_eq!(dashboard(&legacy, &json!({})).unwrap()["stats"]["total"], 1);
        assert_eq!(settings(&legacy).unwrap()["auto_enabled"], 1);
        assert_eq!(settings(&db).unwrap()["auto_enabled"], 0);
    }

    #[test]
    fn daily_limit_can_pause_new_learning_and_changes_take_effect_today() {
        let (db, sense) = setup();
        enroll(&db, &json!({"sense_id":sense})).unwrap();
        run(&db, "review_daily_save", &json!({"daily_new_limit":0})).unwrap();
        assert!(next(&db, &json!({})).unwrap().is_null());
        run(&db, "review_daily_save", &json!({"daily_new_limit":1})).unwrap();
        let q = next(&db, &json!({})).unwrap();
        prepare(&db, &json!({"id":q["id"],"answer":"word"})).unwrap();
        finish(&db, &json!({"id":q["id"],"rating":3})).unwrap();
        let doc = store::import(&db, "Next", "txt", "Another word.").unwrap();
        let mark=store::run(&db,"annotate",&json!({"document_id":doc,"start":0,"end":7,"lemma":"another","meaning":"另一个","ungrouped_capture":true})).unwrap();
        let other = db
            .one("SELECT sense_id FROM occurrences WHERE id=?1", &[mark])
            .unwrap()["sense_id"]
            .clone();
        enroll(&db, &json!({"sense_id":other})).unwrap();
        assert!(next(&db, &json!({})).unwrap().is_null());
        run(&db, "review_daily_save", &json!({"daily_new_limit":0})).unwrap();
        db.write(
            "UPDATE review_cards SET due=1 WHERE sense_id=?1",
            &[sense.clone()],
        )
        .unwrap();
        assert_eq!(next(&db, &json!({})).unwrap()["sense_id"], sense);
        for limit in [json!(-1), json!(1.5), json!(1001)] {
            assert!(run(&db, "review_daily_save", &json!({"daily_new_limit":limit})).is_err());
        }
    }
    #[test]
    fn daily_settings_migrate_and_roundtrip_previous_backup() {
        let (db, _) = setup();
        db.batch("DROP TABLE review_settings;CREATE TABLE review_settings(id INTEGER PRIMARY KEY,auto_enabled INTEGER,min_links INTEGER);INSERT INTO review_settings VALUES(1,0,7)").unwrap();
        init(&db).unwrap();
        assert_eq!(
            settings(&db).unwrap(),
            json!({"auto_enabled":0,"min_links":7,"daily_new_limit":10})
        );
        save_daily(&db, &json!({"daily_new_limit":23})).unwrap();
        let data = store::backup_data(&db).unwrap();
        let copy = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&copy).unwrap();
        store::run(&copy, "restore", &data).unwrap();
        assert_eq!(settings(&copy).unwrap()["daily_new_limit"], 23);
        let mut old = data;
        old["version"] = json!(14);
        old["review_settings"][0]
            .as_object_mut()
            .unwrap()
            .remove("daily_new_limit");
        let legacy = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&legacy).unwrap();
        store::run(&legacy, "restore", &old).unwrap();
        assert_eq!(
            settings(&legacy).unwrap(),
            json!({"auto_enabled":0,"min_links":7,"daily_new_limit":10})
        );
    }
}

fn save_daily(db: &Db, p: &V) -> Result<V> {
    let limit = p["daily_new_limit"]
        .as_i64()
        .filter(|n| (0..=1000).contains(n))
        .ok_or("每天新学上限应为 0 至 1000 的整数")?;
    db.write(
        "UPDATE review_settings SET daily_new_limit=?1 WHERE id=1",
        &[json!(limit)],
    )?;
    dashboard(db, p)
}
