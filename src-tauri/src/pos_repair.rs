use crate::{
    ai,
    sqlite::{Db, Result},
};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
struct Change {
    id: V,
    before: String,
    after: String,
}
struct Plan {
    summary: V,
    changes: Vec<Change>,
    unknown: Vec<V>,
}
fn ambiguous_entry(value: &V) -> bool {
    let raw = value
        .as_str()
        .unwrap_or_default()
        .replace(" or ", ",")
        .replace('或', ",");
    let categories: BTreeSet<String> = raw
        .split(['/', ',', '，', ';', '；', '、', '|', '(', ')', '（', '）'])
        .filter_map(|part| {
            ai::sense_entry_pos(&json!({"learning":{"entry_part_of_speech":part}}))
                .as_str()
                .map(str::to_owned)
        })
        .collect();
    categories.len() > 1
}
fn plan(db: &Db) -> Result<Plan> {
    let rows=db.query("SELECT s.id AS sense_id,e.lemma,s.meaning,o.id AS occurrence_id,o.surface AS source_surface,o.context,o.learning,m.part_of_speech AS manual_entry_pos FROM senses s JOIN expressions e ON e.id=s.expression_id LEFT JOIN occurrences o ON o.sense_id=s.id LEFT JOIN sense_pos m ON m.sense_id=s.id ORDER BY s.id,o.id",&[])?;
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&rows).map_err(|e| e.to_string())?)
    );
    let mut groups: BTreeMap<String, Vec<&V>> = BTreeMap::new();
    for row in &rows {
        groups
            .entry(row["sense_id"].as_str().unwrap().to_owned())
            .or_default()
            .push(row);
    }
    let (mut affected, mut conflicts, mut unknown, mut invalid) = (0, 0, 0, 0);
    let mut examples = Vec::new();
    let mut changes = Vec::new();
    let mut unknown_items = Vec::new();
    for (sense, notes) in &groups {
        if !notes[0]["manual_entry_pos"].is_null() {
            continue;
        }
        let mut evidence = BTreeSet::new();
        let mut pending = Vec::new();
        let mut unclear = false;
        for note in notes {
            let Some(raw) = note["learning"].as_str() else {
                continue;
            };
            let Ok(mut learning) = serde_json::from_str::<V>(raw) else {
                invalid += 1;
                continue;
            };
            if !learning.is_object() || ai::validate_learning(&learning).is_err() {
                invalid += 1;
                continue;
            }
            if ambiguous_entry(&learning["entry_part_of_speech"]) {
                unclear = true;
                continue;
            }
            let explicit = ai::sense_entry_pos(&json!({"learning":learning}));
            if let Some(pos) = explicit.as_str() {
                evidence.insert(pos.to_owned());
            } else if learning["entry_part_of_speech"]
                .as_str()
                .is_some_and(|v| !v.trim().is_empty())
            {
                unclear = true;
                continue;
            } else {
                pending.push((*note, learning.clone()));
            }
            // Independently inspect old context evidence; it may expose a previously mixed sense.
            learning["entry_part_of_speech"] = V::Null;
            let mut input = (*note).clone();
            input["learning"] = learning;
            if let Some(pos) = ai::infer_legacy_entry_pos(&input).as_str() {
                evidence.insert(pos.to_owned());
            }
        }
        if pending.is_empty() {
            continue;
        }
        if unclear || evidence.len() > 1 {
            conflicts += 1;
            continue;
        }
        let Some(pos) = evidence.first() else {
            unknown += 1;
            let unchanged_notes: Vec<V> = notes
                .iter()
                .map(|note| {
                    let mut value = (**note).clone();
                    value.as_object_mut().unwrap().remove("manual_entry_pos");
                    value
                })
                .collect();
            let fingerprint = format!(
                "{:x}",
                Sha256::digest(serde_json::to_vec(&unchanged_notes).map_err(|e| e.to_string())?)
            );
            let contexts:Vec<V>=pending.iter().take(2).map(|(note,learning)|json!({"surface":note["source_surface"],"context":short_context(note["context"].as_str().unwrap_or_default()),"part_of_speech":learning["part_of_speech"]})).collect();
            unknown_items.push(json!({"id":sense,"lemma":notes[0]["lemma"],"meaning":notes[0]["meaning"],"fingerprint":fingerprint,"contexts":contexts}));
            continue;
        };
        affected += 1;
        examples.push(json!({"id":sense,"lemma":notes[0]["lemma"],"meaning":notes[0]["meaning"],"part_of_speech":pos,"records":pending.len()}));
        for (note, mut learning) in pending {
            learning["entry_part_of_speech"] = json!(pos);
            changes.push(Change {
                id: note["occurrence_id"].clone(),
                before: note["learning"].as_str().unwrap().to_owned(),
                after: learning.to_string(),
            });
        }
    }
    Ok(Plan {
        summary: json!({"fingerprint":fingerprint,"scanned":groups.len(),"repairable":affected,"records":changes.len(),"conflicts":conflicts,"unknown":unknown,"invalid_records":invalid,"examples":examples}),
        changes,
        unknown: unknown_items,
    })
}
pub fn preview(db: &Db) -> Result<V> {
    Ok(plan(db)?.summary)
}
pub fn apply(db: &Db, p: &V) -> Result<V> {
    db.transaction(||{
 let plan=plan(db)?;if p["fingerprint"]!=plan.summary["fingerprint"]{return Err("词库在检查后有变化，请重新检查再修复".into());}
 if plan.changes.is_empty(){return Ok(json!({"repaired":0,"records":0}));}
 let saved:Vec<V>=plan.changes.iter().map(|c|json!({"id":c.id,"before":c.before,"after":c.after})).collect();
 for change in &plan.changes{db.write("UPDATE occurrences SET learning=?2 WHERE id=?1 AND learning=?3",&[change.id.clone(),json!(change.after),json!(change.before)])?;}
 db.write("INSERT INTO operation_history(payload) VALUES(?1)",&[json!(json!({"operation":"entry_pos_repair","changes":saved}).to_string())])?;
 let undo_id=db.one("SELECT last_insert_rowid() AS id",&[])?["id"].clone();
 Ok(json!({"repaired":plan.summary["repairable"],"records":plan.changes.len(),"conflicts":plan.summary["conflicts"],"unknown":plan.summary["unknown"],"undo_id":undo_id}))
})
}
pub fn undo_entry(db: &Db, entry: &V) -> Result<V> {
    let payload: V = serde_json::from_str(entry["payload"].as_str().ok_or("修复记录无效")?)
        .map_err(|_| "修复记录无效")?;
    if payload["operation"] != "entry_pos_repair" {
        return Err("最近一次操作已经变化，不能撤销这次修复".into());
    }
    let mut restored = 0;
    let mut skipped = 0;
    for row in payload["changes"].as_array().ok_or("修复记录无效")? {
        if db
            .query(
                "SELECT 1 FROM occurrences WHERE id=?1 AND learning=?2",
                &[row["id"].clone(), row["after"].clone()],
            )?
            .is_empty()
        {
            skipped += 1;
            continue;
        }
        db.write(
            "UPDATE occurrences SET learning=?2 WHERE id=?1",
            &[row["id"].clone(), row["before"].clone()],
        )?;
        restored += 1;
    }
    db.write(
        "DELETE FROM operation_history WHERE id=?1",
        &[entry["id"].clone()],
    )?;
    Ok(json!({"restored":restored,"skipped":skipped}))
}
pub fn undo(db: &Db, p: &V) -> Result<V> {
    db.transaction(|| {
        let entry = db
            .one(
                "SELECT * FROM operation_history ORDER BY id DESC LIMIT 1",
                &[],
            )
            .map_err(|_| "没有可撤销的修复记录")?;
        if entry["id"] != p["undo_id"] {
            return Err("最近一次操作已经变化，不能撤销这次修复".into());
        }
        undo_entry(db, &entry)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    fn base() -> Db {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&db).unwrap();
        db
    }
    fn learning(pos: &str) -> V {
        json!({"part_of_speech":pos,"usage_note":"用法","example":"A feud lasted for years.","related":[],"etymology":"保留词源","mnemonic":"保留速记"})
    }
    fn add(
        db: &Db,
        lemma: &str,
        surface: &str,
        meaning: &str,
        value: &V,
        sense: Option<&V>,
    ) -> (V, V) {
        let text = format!("They saw {surface}.");
        let doc = store::import(db, "Test", "txt", &text).unwrap();
        let p = if let Some(sense) = sense {
            json!({"document_id":doc,"start":9,"end":9+surface.encode_utf16().count(),"sense_id":sense,"learning":value})
        } else {
            json!({"document_id":doc,"start":9,"end":9+surface.encode_utf16().count(),"lemma":lemma,"meaning":meaning,"learning":value,"ungrouped_capture":true})
        };
        let mark = store::run(db, "annotate", &p).unwrap();
        let sense = db
            .one(
                "SELECT sense_id FROM occurrences WHERE id=?1",
                &[mark.clone()],
            )
            .unwrap()["sense_id"]
            .clone();
        (sense, mark)
    }
    #[test]
    fn feud_repair_fills_entry_category_and_blocks_verb_reuse() {
        let db = base();
        let old = learning("名词");
        let (sense, mark) = add(&db, "feud", "feud", "长期争吵或敌对关系", &old, None);
        let scan = preview(&db).unwrap();
        assert_eq!(scan["repairable"], 1);
        let done = apply(&db, &scan).unwrap();
        assert_eq!(done["records"], 1);
        let raw = db
            .one(
                "SELECT learning FROM occurrences WHERE id=?1",
                &[mark.clone()],
            )
            .unwrap()["learning"]
            .as_str()
            .unwrap()
            .to_owned();
        let mut value: V = serde_json::from_str(&raw).unwrap();
        assert_eq!(value["entry_part_of_speech"], "名词");
        value
            .as_object_mut()
            .unwrap()
            .remove("entry_part_of_speech");
        assert_eq!(value, old);
        let mut verb =
            json!({"lemma":"feud","sense_id":sense,"learning":{"entry_part_of_speech":"动词"}});
        assert!(!ai::guard_sense_reuse(
            &mut verb,
            &json!({"id":sense,"learning":raw}),
            false
        ));
        assert!(verb["sense_id"].is_null());
        assert_eq!(preview(&db).unwrap()["repairable"], 0);
        undo(&db, &done).unwrap();
        assert_eq!(
            serde_json::from_str::<V>(
                db.one("SELECT learning FROM occurrences WHERE id=?1", &[mark])
                    .unwrap()["learning"]
                    .as_str()
                    .unwrap()
            )
            .unwrap(),
            old
        );
    }
    #[test]
    fn conflicting_records_and_derived_forms_are_not_guessed() {
        let db = base();
        let (sense, _) = add(&db, "feud", "feud", "争斗", &learning("名词"), None);
        add(&db, "feud", "feud", "争斗", &learning("动词"), Some(&sense));
        add(
            &db,
            "harrow",
            "harrowing",
            "折磨；蹂躏",
            &learning("形容词"),
            None,
        );
        let scan = preview(&db).unwrap();
        assert_eq!(scan["repairable"], 0);
        assert_eq!(scan["conflicts"], 1);
        assert_eq!(scan["unknown"], 1);
        assert_eq!(apply(&db, &scan).unwrap()["records"], 0);
    }
    #[test]
    fn stale_previews_are_rejected_and_undo_preserves_later_edits() {
        let db = base();
        let (sense, a) = add(&db, "feud", "feud", "争斗", &learning("名词"), None);
        let old = preview(&db).unwrap();
        let (_, b) = add(&db, "feud", "feud", "争斗", &learning("名词"), Some(&sense));
        assert!(apply(&db, &old).unwrap_err().contains("变化"));
        let result = apply(&db, &preview(&db).unwrap()).unwrap();
        let changed = json!({"part_of_speech":"名词","entry_part_of_speech":"名词","usage_note":"用户修改的笔记","example":"An example.","related":[]});
        db.write(
            "UPDATE occurrences SET learning=?2 WHERE id=?1",
            &[a.clone(), json!(changed.to_string())],
        )
        .unwrap();
        let result = undo(&db, &result).unwrap();
        assert_eq!(result["restored"], 1);
        assert_eq!(result["skipped"], 1);
        let value = db
            .one("SELECT learning FROM occurrences WHERE id=?1", &[a])
            .unwrap();
        assert_eq!(
            serde_json::from_str::<V>(value["learning"].as_str().unwrap()).unwrap(),
            changed
        );
        assert!(serde_json::from_str::<V>(
            db.one("SELECT learning FROM occurrences WHERE id=?1", &[b])
                .unwrap()["learning"]
                .as_str()
                .unwrap()
        )
        .unwrap()["entry_part_of_speech"]
            .is_null());
    }

    #[test]
    fn mixed_declared_categories_are_skipped_and_global_undo_can_restore_repairs() {
        let db = base();
        let mut mixed = learning("名词");
        mixed["entry_part_of_speech"] = json!("名词或动词");
        let (sense, _) = add(&db, "feud", "feud", "争斗", &mixed, None);
        add(&db, "feud", "feud", "争斗", &learning("名词"), Some(&sense));
        assert_eq!(preview(&db).unwrap()["conflicts"], 1);
        let db = base();
        let (_, mark) = add(&db, "feud", "feud", "争斗", &learning("名词"), None);
        apply(&db, &preview(&db).unwrap()).unwrap();
        store::run(&db, "undo", &json!({})).unwrap();
        let row = db
            .one("SELECT learning FROM occurrences WHERE id=?1", &[mark])
            .unwrap();
        assert!(
            serde_json::from_str::<V>(row["learning"].as_str().unwrap()).unwrap()
                ["entry_part_of_speech"]
                .is_null()
        );
    }
}

fn short_context(text: &str) -> String {
    if let Some((before, tail)) = text.split_once('⟦') {
        if let Some((word, after)) = tail.split_once('⟧') {
            let before = before
                .chars()
                .rev()
                .take(100)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<String>();
            return format!(
                "{}⟦{}⟧{}",
                before,
                word,
                after.chars().take(100).collect::<String>()
            );
        }
    }
    text.chars().take(220).collect()
}
pub fn checked_pos(value: &V) -> Option<&'static str> {
    let raw = value.as_str()?.trim();
    for (en, local) in [
        ("noun", "名词"),
        ("verb", "动词"),
        ("adjective", "形容词"),
        ("adverb", "副词"),
        ("pronoun", "代词"),
        ("preposition", "介词"),
        ("conjunction", "连词"),
        ("determiner", "限定词"),
        ("interjection", "感叹词"),
    ] {
        if raw == en || raw == local {
            return Some(local);
        }
    }
    None
}
pub fn ai_batch(db: &Db, p: &V) -> Result<V> {
    let cursor = crate::store::field(p, "cursor", 36, false)?;
    if !cursor.is_empty() {
        uuid::Uuid::parse_str(cursor).map_err(|_| "检查位置无效")?;
    }
    let plan = plan(db)?;
    let remaining: Vec<_> = plan
        .unknown
        .iter()
        .filter(|r| r["id"].as_str().unwrap() > cursor)
        .collect();
    let rows: Vec<_> = remaining.iter().take(20).map(|r| (*r).clone()).collect();
    let next = if remaining.len() > 20 {
        rows.last().map(|r| r["id"].clone()).unwrap_or(V::Null)
    } else {
        V::Null
    };
    Ok(json!({"rows":rows,"total":plan.unknown.len(),"next":next}))
}
pub fn ai_apply(db: &Db, p: &V) -> Result<V> {
    db.transaction(|| {
        let rows = p["rows"]
            .as_array()
            .filter(|rows| rows.len() <= 20)
            .ok_or("每批最多应用 20 个义项")?;
        let mut seen = BTreeSet::new();
        let mut checked = Vec::new();
        for row in rows {
            let id = crate::store::field(row, "id", 36, true)?;
            if !seen.insert(id) {
                return Err("应用列表有重复义项".into());
            }
            let pos = checked_pos(&row["part_of_speech"]).ok_or("请选择明确的收录词性")?;
            checked.push((row, pos));
        }
        let plan = plan(db)?;
        let mut changes = Vec::new();
        let mut repaired = 0;let mut applied_ids=Vec::new();
        let mut skipped = 0;
        for (row, pos) in checked {
            let current = plan.unknown.iter().find(|item| item["id"] == row["id"]);
            if current.is_none() || current.unwrap()["fingerprint"] != row["fingerprint"] {
                skipped += 1;
                continue;
            }
            let start = changes.len();
            for saved in db.query(
                "SELECT id,learning FROM occurrences WHERE sense_id=?1 AND learning IS NOT NULL",
                &[row["id"].clone()],
            )? {
                let Some(raw) = saved["learning"].as_str() else {
                    continue;
                };
                let Ok(mut value) = serde_json::from_str::<V>(raw) else {
                    continue;
                };
                if ai::validate_learning(&value).is_err()
                    || !ai::sense_entry_pos(&json!({"learning":value})).is_null()
                {
                    continue;
                }
                value["entry_part_of_speech"] = json!(pos);
                changes.push(Change {
                    id: saved["id"].clone(),
                    before: raw.to_owned(),
                    after: value.to_string(),
                });
            }
            if changes.len() > start {
                repaired += 1;applied_ids.push(row["id"].clone());
            } else {
                skipped += 1;
            }
        }
        if changes.is_empty() {
            return Ok(json!({"repaired":0,"records":0,"skipped":skipped,"applied_ids":[]}));
        }
        let saved: Vec<V> = changes
            .iter()
            .map(|c| json!({"id":c.id,"before":c.before,"after":c.after}))
            .collect();
        for c in &changes {
            db.write(
                "UPDATE occurrences SET learning=?2 WHERE id=?1 AND learning=?3",
                &[c.id.clone(), json!(c.after), json!(c.before)],
            )?;
        }
        db.write(
            "INSERT INTO operation_history(payload) VALUES(?1)",
            &[json!(
                json!({"operation":"entry_pos_repair","changes":saved}).to_string()
            )],
        )?;
        let undo_id = db.one("SELECT last_insert_rowid() AS id", &[])?["id"].clone();
        Ok(json!({"repaired":repaired,"records":changes.len(),"skipped":skipped,"undo_id":undo_id,"applied_ids":applied_ids}))
    })
}

#[cfg(test)]
mod ai_tests {
    use super::*;
    use crate::store;
    fn db() -> Db {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&db).unwrap();
        db
    }
    fn unknown(db: &Db, n: usize) -> V {
        let doc = store::import(db, "Example", "txt", "A harrowing story.").unwrap();
        let mark=store::run(db,"annotate",&json!({"document_id":doc,"start":2,"end":11,"lemma":format!("harrow{n}"),"meaning":"折磨；蹂躏","learning":{"part_of_speech":"形容词","usage_note":"旧用法","example":"A harrowing story.","related":[],"etymology":"词源保留","mnemonic":"速记保留"},"ungrouped_capture":true})).unwrap();
        db.one("SELECT sense_id FROM occurrences WHERE id=?1", &[mark])
            .unwrap()["sense_id"]
            .clone()
    }
    #[test]
    fn batches_are_twenty_read_only_and_continue_without_repeating() {
        let db = db();
        for n in 0..21 {
            unknown(&db, n);
        }
        let before = store::backup_data(&db).unwrap();
        let a = ai_batch(&db, &json!({})).unwrap();
        assert_eq!(a["rows"].as_array().unwrap().len(), 20);
        assert_eq!(a["total"], 21);
        let b = ai_batch(&db, &json!({"cursor":a["next"]})).unwrap();
        assert_eq!(b["rows"].as_array().unwrap().len(), 1);
        assert!(b["next"].is_null());
        assert!(a["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["id"] != b["rows"][0]["id"]));
        assert_eq!(store::backup_data(&db).unwrap(), before);
    }
    #[test]
    fn only_confirmed_unchanged_missing_categories_are_written_and_undoable() {
        let db = db();
        let first = unknown(&db, 1);
        let second = unknown(&db, 2);
        let batch = ai_batch(&db, &json!({})).unwrap();
        let rows:Vec<V>=batch["rows"].as_array().unwrap().iter().map(|row|json!({"id":row["id"],"fingerprint":row["fingerprint"],"part_of_speech":"动词"})).collect();
        db.write(
            "UPDATE senses SET meaning='用户改过的释义' WHERE id=?1",
            &[second],
        )
        .unwrap();
        let result = ai_apply(&db, &json!({"rows":rows})).unwrap();
        assert_eq!(result["repaired"], 1);
        assert_eq!(result["skipped"], 1);
        assert_eq!(result["applied_ids"], json!([first]));
        let saved = db
            .one(
                "SELECT learning FROM occurrences WHERE sense_id=?1",
                &[first.clone()],
            )
            .unwrap();
        let value: V = serde_json::from_str(saved["learning"].as_str().unwrap()).unwrap();
        assert_eq!(value["entry_part_of_speech"], "动词");
        assert_eq!(value["part_of_speech"], "形容词");
        assert_eq!(value["etymology"], "词源保留");
        assert_eq!(value["mnemonic"], "速记保留");
        assert_eq!(ai_apply(&db, &json!({"rows":rows})).unwrap()["repaired"], 0);
        undo(&db, &result).unwrap();
        let saved = db
            .one(
                "SELECT learning FROM occurrences WHERE sense_id=?1",
                &[first],
            )
            .unwrap();
        assert!(
            serde_json::from_str::<V>(saved["learning"].as_str().unwrap()).unwrap()
                ["entry_part_of_speech"]
                .is_null()
        );
    }
    #[test]
    fn malformed_or_duplicate_confirmations_never_partially_write() {
        let db = db();
        unknown(&db, 1);
        let batch = ai_batch(&db, &json!({})).unwrap();
        let mut row = batch["rows"][0].clone();
        row["part_of_speech"] = json!("noun/verb");
        assert!(ai_apply(&db, &json!({"rows":[row]})).is_err());
        let mut row = batch["rows"][0].clone();
        row["part_of_speech"] = json!("verb");
        assert!(ai_apply(&db, &json!({"rows":[row,row]})).is_err());
        assert_eq!(ai_batch(&db, &json!({})).unwrap()["total"], 1);
    }
}
