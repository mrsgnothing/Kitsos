import { readFileSync } from 'node:fs';
const rules = JSON.parse(readFileSync(new URL('../config/hqFilter.json', import.meta.url), 'utf8'));
const substitutions = { '0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s',
  'а':'a','е':'e','і':'i','о':'o','с':'c','р':'p','х':'x','у':'y','ɡ':'g' };
export function normalize(text) {
  return text.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{Cf}]/gu,'')
    .replace(/[013457@$аеіосрхуɡ]/gu, c => substitutions[c]);
}
// Linear scan of bounded tokens, avoiding backtracking on long punctuation runs.
const deny = new Set([...rules.terms,...rules.phrases].map(t => t.replaceAll(' ','')));
export function severe(text) {
  const words = normalize(text.replace(/https?:\/\/\S+/gi,' ')).match(/[a-z]+/g) || [];
  for (let i=0; i<words.length; i++) {
    let phrase = '';
    for (let j=i; j<words.length && phrase.length<36; j++) {
      phrase = (phrase+words[j]).replace(/(.)\1{2,}/g,'$1$1');
      if (deny.has(phrase)) return true;
    }
  }
  return false;
}
export function spam(history, text, now) {
  const normalized = normalize(text).replace(/\s+/g,' ').trim();
  const links = normalized.match(/(?:https?:\/\/|www\.|discord(?:app)?\.com\/invite\/|discord\.gg\/)/g) || [];
  const invite = /discord(?:\.gg|(?:app)?\.com\/invite)\//.test(normalized);
  while (history.length && now-history[0].time>=60000) history.shift();
  history.push({time:now, normalized, invite, linked:links.length>0});
  if (history.length>20) history.shift();
  if (invite && history.filter(h=>h.invite).length>1) return 'repeated invite';
  if (links.length>=6 || (links.length && history.filter(h=>h.linked && now-h.time<15000).length>=4)) return 'link flood';
  if (normalized && history.filter(h=>h.normalized===normalized && now-h.time<15000).length>=3) return 'duplicate spam';
  if (history.filter(h=>now-h.time<6000).length>=7) return 'message flood';
}

