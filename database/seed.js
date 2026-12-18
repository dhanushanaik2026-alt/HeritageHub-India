require("dotenv").config();
const fs=require("fs"),path=require("path"),{Pool}=require("pg");
const pool=new Pool({connectionString:process.env.DATABASE_URL});
(async()=>{const client=await pool.connect();try{await client.query("BEGIN");
const rows=JSON.parse(fs.readFileSync(path.join(__dirname,"..","data.json"),"utf8"));
const states=[...new Set(rows.flatMap(x=>x.states||[x.state]))],cats=[...new Set(rows.map(x=>x.category))],sm={},cm={};
for(const s of states){const r=await client.query("INSERT INTO states(state_name) VALUES($1) ON CONFLICT(state_name) DO UPDATE SET state_name=EXCLUDED.state_name RETURNING state_id",[s]);sm[s]=r.rows[0].state_id;}
for(const c of cats){const r=await client.query("INSERT INTO categories(category_name) VALUES($1) ON CONFLICT(category_name) DO UPDATE SET category_name=EXCLUDED.category_name RETURNING category_id",[c]);cm[c]=r.rows[0].category_id;}
let added=0,updated=0;
for(const x of rows){let r=await client.query("SELECT item_id FROM heritage_items WHERE state_id=$1 AND category_id=$2 AND item_name=$3",[sm[x.state],cm[x.category],x.title]);let id;
if(r.rowCount){id=r.rows[0].item_id;await client.query("UPDATE heritage_items SET details=$2,source_pdf=$3,source_page=$4,source_references=$5::jsonb,updated_at=now() WHERE item_id=$1",[id,x.details,x.source,x.page,JSON.stringify(x.sources||[{state:x.state,source:x.source,page:x.page}])]);updated++;}
else{r=await client.query("INSERT INTO heritage_items(state_id,category_id,item_name,details,source_pdf,source_page,source_references) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING item_id",[sm[x.state],cm[x.category],x.title,x.details,x.source,x.page,JSON.stringify(x.sources||[{state:x.state,source:x.source,page:x.page}])]);id=r.rows[0].item_id;added++;}
for(const st of x.states||[x.state]) await client.query("INSERT INTO heritage_item_states(item_id,state_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,sm[st]]);
for(let i=0;i<(x.images||[]).length;i++){const img=x.images[i];await client.query("INSERT INTO item_images(item_id,image_path,image_order,source_context) SELECT $1,$2,$3,$4::jsonb WHERE NOT EXISTS(SELECT 1 FROM item_images WHERE item_id=$1 AND image_path=$2)",[id,img,i+1,JSON.stringify((x.image_sources||[]).filter(ref=>ref.image===img).map(({image,...ref})=>ref))]);}
}
await client.query("COMMIT");console.log(`Seed complete: ${added} inserted, ${updated} updated; source collection ${rows.length} entries.`);}
catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();await pool.end();}})().catch(e=>{console.error(e);process.exit(1)});
