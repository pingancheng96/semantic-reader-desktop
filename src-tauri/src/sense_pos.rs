use crate::{
    ai, pos_repair,
    sqlite::{Db, Result},
    store,
};
use serde_json::{json, Value as V};
pub fn init(db: &Db) -> Result<()> {
    db.batch("CREATE TABLE IF NOT EXISTS sense_pos(
 sense_id TEXT PRIMARY KEY REFERENCES senses(id) ON DELETE CASCADE,part_of_speech TEXT NOT NULL);
 CREATE VIEW IF NOT EXISTS sense_pos_values AS SELECT s.id AS sense_id,
 coalesce(m.part_of_speech,(SELECT CASE WHEN json_valid(o.learning) THEN json_extract(o.learning,'$.entry_part_of_speech') END FROM occurrences o
 WHERE o.sense_id=s.id AND CASE WHEN json_valid(o.learning) THEN json_type(o.learning,'$.entry_part_of_speech')='text' AND length(trim(json_extract(o.learning,'$.entry_part_of_speech')))>0 ELSE 0 END
 ORDER BY o.rowid DESC LIMIT 1),'') AS part_of_speech,
 CASE WHEN m.sense_id IS NULL THEN 0 ELSE 1 END AS manual
 FROM senses s LEFT JOIN sense_pos m ON m.sense_id=s.id;")
}
pub fn get(db: &Db, p: &V) -> Result<V> {
    let key = store::field(p, "id", 36, true)?;
    let row=db.one("SELECT s.id,m.part_of_speech AS manual_part_of_speech,v.part_of_speech FROM senses s LEFT JOIN sense_pos m ON m.sense_id=s.id LEFT JOIN sense_pos_values v ON v.sense_id=s.id WHERE s.id=?1",&[json!(key)])?;
    let normalized = ai::sense_entry_pos(&json!({"entry_part_of_speech":row["part_of_speech"]}));
    Ok(
        json!({"id":key,"part_of_speech":normalized,"manual_part_of_speech":row["manual_part_of_speech"]}),
    )
}
pub fn save(db: &Db, p: &V) -> Result<V> {
    db.transaction(||{
 let current=get(db,p)?;if current["manual_part_of_speech"]!=p["previous"]{return Err("词性已被修改，请重新打开编辑后再保存".into());}
 let raw=match &p["part_of_speech"]{V::Null=>"",V::String(value)=>value.trim(),_=>return Err("词性格式无效".into())};
 if raw.is_empty(){db.query("DELETE FROM sense_pos WHERE sense_id=?1",&[current["id"].clone()])?;}
 else{let pos=pos_repair::checked_pos(&p["part_of_speech"]).ok_or("请选择有效的收录词性")?;
 db.write("INSERT INTO sense_pos VALUES(?1,?2) ON CONFLICT(sense_id) DO UPDATE SET part_of_speech=excluded.part_of_speech",&[current["id"].clone(),json!(pos)])?;}
 get(db,p)
})
}
pub fn merge(db: &Db, source: &V, target: &V) -> Result<()> {
    let a = db.query(
        "SELECT part_of_speech FROM sense_pos WHERE sense_id=?1",
        &[source.clone()],
    )?;
    let b = db.query(
        "SELECT part_of_speech FROM sense_pos WHERE sense_id=?1",
        &[target.clone()],
    )?;
    if let (Some(a), Some(b)) = (a.first(), b.first()) {
        if a["part_of_speech"] != b["part_of_speech"] {
            return Err("两个义项的手动词性不同，请先核对后再合并".into());
        }
    }
    db.query(
        "INSERT OR IGNORE INTO sense_pos SELECT ?2,part_of_speech FROM sense_pos WHERE sense_id=?1",
        &[source.clone(), target.clone()],
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> (Db, V, V) {
        let db = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&db).unwrap();
        let doc = store::import(&db, "Test", "txt", "A feud begins.").unwrap();
        let learning = json!({"part_of_speech":"名词","entry_part_of_speech":"名词","usage_note":"原有用法","example":"A feud begins.","related":[],"etymology":"旧词源","mnemonic":"旧速记"});
        let mark=store::run(&db,"annotate",&json!({"document_id":doc,"start":2,"end":6,"lemma":"feud","meaning":"争斗","ungrouped_capture":true,"learning":learning})).unwrap();
        let sense = db
            .one(
                "SELECT sense_id FROM occurrences WHERE id=?1",
                &[mark.clone()],
            )
            .unwrap()["sense_id"]
            .clone();
        (db, sense, mark)
    }
    #[test]
    fn manual_category_overrides_saved_metadata_without_changing_context_notes() {
        let (db, sense, mark) = setup();
        let before = db
            .one("SELECT * FROM occurrences WHERE id=?1", &[mark.clone()])
            .unwrap();
        let saved = save(
            &db,
            &json!({"id":sense,"previous":null,"part_of_speech":"动词"}),
        )
        .unwrap();
        assert_eq!(saved["part_of_speech"], "动词");
        assert_eq!(saved["manual_part_of_speech"], "动词");
        assert!(save(
            &db,
            &json!({"id":sense,"previous":"动词","part_of_speech":42})
        )
        .is_err());
        assert_eq!(
            db.one("SELECT * FROM occurrences WHERE id=?1", &[mark])
                .unwrap(),
            before
        );
        let options = store::candidates(
            &db,
            &json!({"document_id":before["document_id"],"start":2,"end":6}),
        )
        .unwrap();
        let note = &options["notes"][0];
        assert_eq!(ai::sense_entry_pos(note), "动词");
        let mut noun = json!({"lemma":"feud","learning":{"entry_part_of_speech":"名词"}});
        assert!(!ai::guard_sense_reuse(&mut noun, note, false));
        assert!(save(
            &db,
            &json!({"id":sense,"previous":null,"part_of_speech":"名词"})
        )
        .is_err());
        assert_eq!(
            save(
                &db,
                &json!({"id":sense,"previous":"动词","part_of_speech":null})
            )
            .unwrap()["part_of_speech"],
            "名词"
        );
    }
    #[test]
    fn manual_categories_survive_backup_and_merge_and_work_without_links() {
        let (db, sense, _) = setup();
        save(
            &db,
            &json!({"id":sense,"previous":null,"part_of_speech":"动词"}),
        )
        .unwrap();
        let backup = store::backup_data(&db).unwrap();
        assert_eq!(backup["version"], 18);
        let other = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&other).unwrap();
        store::run(&other, "restore", &backup).unwrap();
        assert_eq!(
            get(&other, &json!({"id":sense})).unwrap()["manual_part_of_speech"],
            "动词"
        );
        let mut legacy = backup;
        legacy["version"] = json!(15);
        legacy.as_object_mut().unwrap().remove("sense_pos");
        let old = Db::open(std::path::Path::new(":memory:")).unwrap();
        store::init(&old).unwrap();
        store::run(&old, "restore", &legacy).unwrap();
        assert!(get(&old, &json!({"id":sense})).unwrap()["manual_part_of_speech"].is_null());
        let saved = db
            .one("SELECT * FROM senses WHERE id=?1", &[sense.clone()])
            .unwrap();
        let target = json!(uuid::Uuid::new_v4().to_string());
        db.write(
            "INSERT INTO senses VALUES(?1,?2,?3,'另一个义项')",
            &[
                target.clone(),
                saved["expression_id"].clone(),
                saved["group_id"].clone(),
            ],
        )
        .unwrap();
        merge(&db, &sense, &target).unwrap();
        assert_eq!(
            get(&db, &json!({"id":target})).unwrap()["part_of_speech"],
            "动词"
        );
        save(
            &db,
            &json!({"id":target,"previous":"动词","part_of_speech":"名词"}),
        )
        .unwrap();
        assert!(merge(&db, &sense, &target).is_err());
    }
    #[test]
    fn repair_tools_preserve_manual_choices_and_reject_old_ai_proposals() {
        let (db, sense, mark) = setup();
        let value = json!({"part_of_speech":"过去分词","usage_note":"旧笔记","example":"Example.","related":[]});
        db.write(
            "UPDATE occurrences SET learning=?2 WHERE id=?1",
            &[mark, json!(value.to_string())],
        )
        .unwrap();
        let old = crate::pos_repair::ai_batch(&db, &json!({})).unwrap();
        assert_eq!(old["rows"].as_array().unwrap().len(), 1);
        save(
            &db,
            &json!({"id":sense,"previous":null,"part_of_speech":"名词"}),
        )
        .unwrap();
        assert_eq!(crate::pos_repair::preview(&db).unwrap()["repairable"], 0);
        assert_eq!(
            crate::pos_repair::ai_batch(&db, &json!({})).unwrap()["total"],
            0
        );
        let mut row = old["rows"][0].clone();
        row["part_of_speech"] = json!("动词");
        assert_eq!(
            crate::pos_repair::ai_apply(&db, &json!({"rows":[row]})).unwrap()["repaired"],
            0
        );
        assert_eq!(
            get(&db, &json!({"id":sense})).unwrap()["part_of_speech"],
            "名词"
        );
    }
}
