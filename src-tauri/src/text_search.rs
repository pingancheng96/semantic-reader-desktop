use crate::{sqlite::{Db,Result},store};
use serde_json::{json,Value as V};

fn hits(text:&str,query:&str,whole:bool,offset:u64,page:Option<u64>,out:&mut Vec<V>)->usize {
    let mut lower=String::new();let mut positions=Vec::new();let mut utf16=0u64;
    for (byte,ch) in text.char_indices(){positions.push((lower.len(),byte,utf16));lower.extend(ch.to_lowercase());utf16+=ch.len_utf16() as u64;}
    positions.push((lower.len(),text.len(),utf16));
    let mut count=0;
    for (at,matched) in lower.match_indices(&query.to_lowercase()){
        let Ok(start)=positions.binary_search_by_key(&at,|item|item.0) else{continue};
        let Ok(end)=positions.binary_search_by_key(&(at+matched.len()),|item|item.0) else{continue};
        let (_,a,start16)=positions[start];let (_,b,end16)=positions[end];
        let word=|ch:char|ch.is_alphanumeric() || ch=='_';
        if whole && (text[..a].chars().next_back().is_some_and(word) || text[b..].chars().next().is_some_and(word)){continue;}
        count+=1;if out.len()>=200{continue;}
        let before=text[..a].char_indices().rev().nth(60).map(|(at,_)|at).unwrap_or(0);
        let after=text[b..].char_indices().nth(100).map(|(at,_)|b+at).unwrap_or(text.len());
        out.push(json!({"start":offset+start16,"end":offset+end16,"page":page,
            "before":&text[before..a],"matched":&text[a..b],"after":&text[b..after]}));
    }
    count
}
pub fn search(db:&Db,p:&V)->Result<V>{
    let id=store::field(p,"id",36,true)?;uuid::Uuid::parse_str(id).map_err(|_|"文本编号无效")?;
    let query=store::field(p,"q",200,true)?;let whole=p["whole"]==true;
    let doc=db.one("SELECT id,title,format,EXISTS(SELECT 1 FROM pdf_files WHERE document_id=documents.id) AS pdf FROM documents WHERE id=?1",&[json!(id)])?;
    let mut found=Vec::new();let mut count=0;
    if doc["pdf"]==1 {
        let pages=db.query("SELECT page FROM pdf_pages WHERE document_id=?1 ORDER BY page",&[json!(id)])?;
        for page in &pages {
            let row=db.one("SELECT offset,text FROM pdf_pages WHERE document_id=?1 AND page=?2",&[json!(id),page["page"].clone()])?;
            count+=hits(row["text"].as_str().unwrap_or_default(),query,whole,row["offset"].as_u64().unwrap_or(0),page["page"].as_u64(),&mut found);
        }
        return Ok(json!({"hits":found,"count":count,"pdf":true,"indexed_pages":pages.len()}));
    }
    let row=db.one("SELECT content FROM documents WHERE id=?1",&[json!(id)])?;
    count+=hits(row["content"].as_str().unwrap_or_default(),query,whole,0,None,&mut found);
    Ok(json!({"hits":found,"count":count,"pdf":false}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn whole_words_case_and_utf16_offsets(){
        let mut out=vec![];
        assert_eq!(hits("😀 Dock dockyard DOCK docks","dock",true,10,None,&mut out),2);
        assert_eq!(out[0]["start"],13);assert_eq!(out[0]["end"],17);assert_eq!(out[1]["matched"],"DOCK");
        let mut out=vec![];assert_eq!(hits("Æble æble","ÆBLE",true,0,Some(2),&mut out),2);
        assert_eq!(out[1]["start"],5);assert_eq!(out[0]["page"],2);
        let mut out=vec![];assert_eq!(hits("docks dockyard","dock",false,0,None,&mut out),2);
    }
    #[test]
    fn search_uses_pdf_pages_without_loading_epub_or_pdf_blobs(){
        let db=Db::open(std::path::Path::new(":memory:")).unwrap();
        db.batch("CREATE TABLE documents(id TEXT,title TEXT,format TEXT,content TEXT);CREATE TABLE pdf_files(document_id TEXT,data TEXT);CREATE TABLE pdf_pages(document_id TEXT,page INTEGER,offset INTEGER,text TEXT);").unwrap();
        let id=uuid::Uuid::new_v4().to_string();
        db.write("INSERT INTO documents VALUES(?1,'Example','txt','Dock dockyard')",&[json!(id)]).unwrap();
        assert_eq!(search(&db,&json!({"id":id,"q":"dock","whole":true})).unwrap()["count"],1);
        db.write("INSERT INTO pdf_files VALUES(?1,'not loaded')",&[json!(id)]).unwrap();
        db.write("INSERT INTO pdf_pages VALUES(?1,2,100,'DOCK')",&[json!(id)]).unwrap();
        let result=search(&db,&json!({"id":id,"q":"dock","whole":true})).unwrap();
        assert_eq!(result["count"],1);assert_eq!(result["hits"][0]["start"],100);assert_eq!(result["hits"][0]["page"],2);
        assert!(search(&db,&json!({"id":id,"q":""})).is_err());
    }
    #[test]
    fn limits_snippets_without_losing_total(){
        let mut out=vec![];assert_eq!(hits(&"dock ".repeat(250),"dock",true,0,None,&mut out),250);assert_eq!(out.len(),200);
    }
}
