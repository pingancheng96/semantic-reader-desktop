use crate::{sqlite::{Db,Result},store};
use serde_json::{json,Value as V};
use std::collections::HashMap;

pub fn init(db:&Db)->Result<()> {
    db.batch("CREATE TABLE IF NOT EXISTS sense_origins (
      sense_id TEXT PRIMARY KEY REFERENCES senses(id) ON DELETE CASCADE,
      etymology TEXT NOT NULL DEFAULT '',mnemonic TEXT NOT NULL DEFAULT '',
      user_edited INTEGER NOT NULL DEFAULT 0 CHECK(user_edited IN (0,1))
    );")?;
    db.transaction(||backfill(db))
}
fn origin(value:&V,key:&str)->String {value[key].as_str().unwrap_or_default().trim().chars().take(400).collect()}
pub fn backfill(db:&Db)->Result<()> {
    let mut best:HashMap<String,(usize,String,String)>=HashMap::new();
    for row in db.query("SELECT sense_id,learning FROM occurrences WHERE learning IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sense_origins x WHERE x.sense_id=occurrences.sense_id) ORDER BY rowid DESC",&[])? {
        let Ok(value)=serde_json::from_str::<V>(row["learning"].as_str().unwrap_or_default())else{continue;};
        let a=origin(&value,"etymology");let b=origin(&value,"mnemonic");let score=usize::from(!a.is_empty())+usize::from(!b.is_empty());
        let key=row["sense_id"].as_str().unwrap().to_owned();
        if best.get(&key).map_or(true,|prior|score>prior.0){best.insert(key,(score,a,b));}
    }
    for (key,(_,a,b)) in best {db.query("INSERT OR IGNORE INTO sense_origins VALUES(?1,?2,?3,0)",&[json!(key),json!(a),json!(b)])?;}
    db.query("INSERT OR IGNORE INTO sense_origins(sense_id) SELECT id FROM senses",&[]).map(|_|())
}
pub fn observe(db:&Db,sense:&V,value:&V)->Result<()> {
    let a=origin(value,"etymology");let b=origin(value,"mnemonic");
    db.query("INSERT OR IGNORE INTO sense_origins(sense_id) VALUES(?1)",&[sense.clone()])?;
    db.query("UPDATE sense_origins SET etymology=CASE WHEN etymology='' THEN ?2 ELSE etymology END,mnemonic=CASE WHEN mnemonic='' THEN ?3 ELSE mnemonic END WHERE sense_id=?1 AND user_edited=0",&[sense.clone(),json!(a),json!(b)]).map(|_|())
}
pub fn get(db:&Db,p:&V)->Result<V> {
    let key=store::field(p,"id",36,true)?;
    db.one("SELECT s.id AS sense_id,coalesce(x.etymology,'') AS etymology,coalesce(x.mnemonic,'') AS mnemonic FROM senses s LEFT JOIN sense_origins x ON x.sense_id=s.id WHERE s.id=?1",&[json!(key)])
}
pub fn save(db:&Db,p:&V)->Result<V> {
    let key=get(db,p)?["sense_id"].clone();
    let a=store::field(p,"etymology",400,false)?;let b=store::field(p,"mnemonic",400,false)?;
    db.write("INSERT INTO sense_origins VALUES(?1,?2,?3,1) ON CONFLICT(sense_id) DO UPDATE SET etymology=excluded.etymology,mnemonic=excluded.mnemonic,user_edited=1",&[key,json!(a),json!(b)])?;
    get(db,p)
}
pub fn merge(db:&Db,source:&V,target:&V)->Result<()> {
    db.query("INSERT OR IGNORE INTO sense_origins(sense_id) VALUES(?1)",&[target.clone()])?;
    db.query("UPDATE sense_origins SET etymology=coalesce((SELECT etymology FROM sense_origins WHERE sense_id=?2),''),mnemonic=coalesce((SELECT mnemonic FROM sense_origins WHERE sense_id=?2),''),user_edited=coalesce((SELECT user_edited FROM sense_origins WHERE sense_id=?2),0) WHERE sense_id=?1 AND etymology='' AND mnemonic='' AND user_edited=0",&[target.clone(),source.clone()]).map(|_|())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn base()->Db {let db=Db::open(std::path::Path::new(":memory:")).unwrap();db.batch("CREATE TABLE senses(id TEXT PRIMARY KEY);CREATE TABLE occurrences(id TEXT PRIMARY KEY,sense_id TEXT,learning TEXT);INSERT INTO senses VALUES('a'),('b');").unwrap();db}
    #[test]
    fn migration_picks_a_complete_record_and_user_edits_are_stable() {
        let db=base();
        let full=json!({"etymology":"共同词根","mnemonic":"完整速记"});let partial=json!({"etymology":"较新但不完整的说明"});
        db.write("INSERT INTO occurrences VALUES('old','a',?1)",&[json!(full.to_string())]).unwrap();
        db.write("INSERT INTO occurrences VALUES('new','a',?1)",&[json!(partial.to_string())]).unwrap();
        init(&db).unwrap();let p=json!({"id":"a"});let canonical=get(&db,&p).unwrap();assert_eq!(canonical["etymology"],"共同词根");assert_eq!(canonical["mnemonic"],"完整速记");
        observe(&db,&json!("a"),&json!({"etymology":"另一个语境词源","mnemonic":"另一个速记"})).unwrap();assert_eq!(get(&db,&p).unwrap(),canonical);
        save(&db,&json!({"id":"a","etymology":"我编辑的词源","mnemonic":"我的速记"})).unwrap();init(&db).unwrap();
        observe(&db,&json!("a"),&full).unwrap();assert_eq!(get(&db,&p).unwrap()["mnemonic"],"我的速记");
        save(&db,&json!({"id":"a","etymology":"","mnemonic":""})).unwrap();observe(&db,&json!("a"),&full).unwrap();init(&db).unwrap();assert_eq!(get(&db,&p).unwrap()["etymology"],"");
        assert_eq!(db.one("SELECT count(*) AS n FROM occurrences",&[]).unwrap()["n"],2);
    }
    #[test]
    fn merging_preserves_one_target_record_and_explicit_empty_edits() {
        let db=base();init(&db).unwrap();observe(&db,&json!("a"),&json!({"etymology":"来源词根","mnemonic":"来源速记"})).unwrap();
        merge(&db,&json!("a"),&json!("b")).unwrap();assert_eq!(get(&db,&json!({"id":"b"})).unwrap()["etymology"],"来源词根");
        save(&db,&json!({"id":"b","etymology":"目标已有词源","mnemonic":"目标已有速记"})).unwrap();merge(&db,&json!("a"),&json!("b")).unwrap();assert_eq!(get(&db,&json!({"id":"b"})).unwrap()["etymology"],"目标已有词源");
        save(&db,&json!({"id":"b","etymology":"","mnemonic":""})).unwrap();merge(&db,&json!("a"),&json!("b")).unwrap();assert_eq!(get(&db,&json!({"id":"b"})).unwrap()["etymology"],"");
    }
}
