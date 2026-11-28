CREATE TABLE IF NOT EXISTS custom_wordlists (
 id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 normalized TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=400)
);
CREATE TABLE IF NOT EXISTS wordlist_members (
 wordlist_id TEXT NOT NULL REFERENCES custom_wordlists(id) ON DELETE CASCADE,
 sense_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 PRIMARY KEY(wordlist_id,sense_id)
);
CREATE INDEX IF NOT EXISTS wordlist_members_sense ON wordlist_members(sense_id);
CREATE TABLE IF NOT EXISTS sense_relations (
 a_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 b_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('synonym','antonym','family','root','spelling','sound')),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=800),
 PRIMARY KEY(a_id,b_id,kind), CHECK(a_id<b_id)
);
CREATE INDEX IF NOT EXISTS sense_relations_b ON sense_relations(b_id);

CREATE TABLE IF NOT EXISTS relation_order (
 source_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 target_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('synonym','antonym','family','root','spelling','sound')),
 position INTEGER NOT NULL CHECK(position>=0),
 PRIMARY KEY(source_id,target_id,kind), CHECK(source_id<>target_id)
);
CREATE TABLE IF NOT EXISTS relation_candidate_cache (
 source_id TEXT NOT NULL REFERENCES senses(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, lemma TEXT NOT NULL, meaning TEXT NOT NULL,
 provider TEXT NOT NULL, model TEXT NOT NULL, version INTEGER NOT NULL,
 words TEXT NOT NULL, PRIMARY KEY(source_id,kind,provider,model,version)
);
