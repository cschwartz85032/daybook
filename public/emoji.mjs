import groups from './emoji-18.0.mjs';

export {groups};
// Keep the familiar names for existing reactions; search also uses the Unicode names.
export const favorites={'❤️':'Heart','👍':'Thumbs up','👎':'Thumbs down','😂':'Laugh','🎉':'Celebrate','😮':'Surprised','👀':'Eyes','🙌':'Raised hands'};
const names=Object.assign({},...Object.values(groups),favorites);
const bySequence=new Map(Object.keys(names).map(emoji=>[emoji.replaceAll('\uFE0F',''),emoji]));
export function canonicalEmoji(value){
  if(typeof value!=='string' || !value || value.length>64)return null;
  if(Object.hasOwn(names,value))return value;
  const full=bySequence.get(value.replaceAll('\uFE0F',''));
  if(!full)return null;
  // Accept keyboard input that omits optional presentation selectors.
  let input=0;
  for(let i=0;i<full.length;i++){
    if(full[i]===value[input])input++;
    else if(full[i]!=='\uFE0F')return null;
  }
  return input===value.length?full:null;
}
export const emojiName=emoji=>names[emoji]||emoji;
