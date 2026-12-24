// Route oyvindblikstad.com/jul/besok, D1 binding DB
// Initialize once: CREATE TABLE visits (id INTEGER PRIMARY KEY, total INTEGER NOT NULL);
export default {
 async fetch(request,env){
  const {pathname}=new URL(request.url);
  if(pathname!='/jul/besok'||request.headers.get('X-Jul')!=='1')return new Response(null,{status:403});
  if(!['GET','POST'].includes(request.method))return new Response(null,{status:405});
  const sql=request.method==='POST'
   ? 'INSERT INTO visits(id,total) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET total=total+1 RETURNING total'
   : 'SELECT total FROM visits WHERE id=1';
  const count=await env.DB.prepare(sql).first('total')??0;
  return Response.json({count},{headers:{'Cache-Control':'no-store'}});
 }
};