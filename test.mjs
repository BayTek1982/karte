const d=x=>x.toISOString().slice(0,10),bis=new Date(),von=new Date(Date.now()-10*864e5);
const z=async(n,u,k=700)=>{try{const r=await fetch(u,{headers:{"User-Agent":"kompass-karte"},signal:AbortSignal.timeout(40000)});const t=await r.text();console.log("##",n,r.status,t.length,t.slice(0,k).replace(/\s+/g," "));return t}catch(e){console.log("##",n,"ERR",e.message)}};
await z("search",`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&fromDate=${d(von)}&toDate=${d(bis)}`);
await z("search2",`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&fromdate=${d(von)}&todate=${d(bis)}&alertlevel=red;orange;green`);
await z("map","https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP?eventtypes=TC",1500);
await z("evapp","https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP",300);
await z("rss","https://www.gdacs.org/xml/rss_tc_7d.xml",300);
const e=await z("eonet","https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&category=severeStorms",200);
try{for(const x of JSON.parse(e).events)console.log(x.title,x.geometry.length,JSON.stringify(x.geometry.at(-1)))}catch{}
const v=await z("vulk","https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=60&category=volcanoes",200);
try{for(const x of JSON.parse(v).events)console.log(x.title,JSON.stringify(x.geometry.at(-1)))}catch{}
await z("nhc","https://www.nhc.noaa.gov/CurrentStorms.json",500);
const b=await z("jtwc","https://www.metoc.navy.mil/jtwc/rss/jtwc.rss",1500);
const n=Math.floor(Date.now()/1000);
const i=await z("ioda",`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/summary?from=${n-86400}&until=${n}&entityType=country`,100);
for(const x of JSON.parse(i).data.slice(0,70))console.log(x.entity.code,x.event_cnt,JSON.stringify(x.scores));
