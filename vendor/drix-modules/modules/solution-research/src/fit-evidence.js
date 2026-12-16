'use strict';
function boilerplate(text) {
  return /cookie|consent preference|accept all|privacy preference/i.test(text)&&!/bank|loan|deposit|fraud|customer|employee|branch|revenue/i.test(text);
}
function evidenceFromAtoms(atoms, sources=[], budget=48000) {
  const byId=new Map(sources.map(s=>[String(s.id||s.source_id),s]));
  const selected=[];let used=0,skipped=0;
  for(const atom of atoms) {
    const text=String(atom.text||atom.claim||'').trim();if(!text)continue;
    if(boilerplate(text)){skipped++;continue;}
    const record=byId.get(String(atom.source_id||atom.sourceId));
    const url=atom.source_url||atom.url||record?.source_url||record?.url||null;
    const id=String(atom.atom_id||atom.id||'atom-'+selected.length);
    const block=`[${id}] ${text}${url?'\nSource: '+url:''}`;
    if(used+block.length>budget)continue;
    used+=block.length;
    selected.push({id,text,sourceUrl:url,sourceId:atom.source_id||atom.sourceId||null});
  }
  return {text:selected.map(a=>`[${a.id}] ${a.text}${a.sourceUrl?'\nSource: '+a.sourceUrl:''}`).join('\n\n'),evidence:selected,
    coverage:{atomsAvailable:atoms.length,atomsIncluded:selected.length,boilerplateExcluded:skipped,partial:selected.length+skipped<atoms.length},
    sources:[...new Map(selected.filter(a=>a.sourceUrl).map(a=>[a.sourceUrl,{url:a.sourceUrl,title:byId.get(String(a.sourceId))?.title||a.sourceUrl}])).values()]};
}
module.exports={evidenceFromAtoms,boilerplate};
