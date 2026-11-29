import {groups,favorites,canonicalEmoji,emojiName} from './emoji.mjs';

const categoryIcons={'Recent & popular':'◷','Smileys & Emotion':'😀','People & Body':'👋','Animals & Nature':'🐻','Food & Drink':'🍎','Travel & Places':'🚗','Activities':'⚽','Objects':'💡','Symbols':'🔣','Flags':'🏳️'};
const tones=['','🏻','🏼','🏽','🏾','🏿'];
const toneNames=['Default','Light','Medium-light','Medium','Medium-dark','Dark'];
const catalog=Object.entries(groups).flatMap(([group,values])=>Object.entries(values).map(([emoji,name])=>({
  emoji,group:group==='Component'?'People & Body':group,
  search:(name+' '+emojiName(emoji)).toLowerCase(),tones:emoji.match(/[🏻-🏿]/gu)||[]
})));
const entries=new Map(catalog.map(e=>[e.emoji,e]));
const baseNames=new Set(catalog.filter(e=>e.tones.length).map(e=>groups[e.group]?.[e.emoji]?.split(':')[0]));
const frequent='Recent & popular';
const batch=96;
function readPreference(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function writePreference(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}

class DaybookEmojiPicker extends HTMLElement {
  static label=emojiName;
  static remember(account,emoji){
    const key='daybook-emoji-recent-'+account,previous=readPreference(key,[]);
    writePreference(key,[emoji,...(Array.isArray(previous)?previous:[]).filter(value=>value!==emoji)].slice(0,24));
  }
  connectedCallback(){
    this.category=frequent;
    const key='daybook-emoji-tone-'+this.dataset.account;
    this.innerHTML=`<div class="emoji-tools"><label class="emoji-search">${icon('search')}<input type="search" placeholder="Search emoji" aria-label="Search emoji" autocomplete="off"></label>
      <label class="emoji-tone" title="Skin tone"><span aria-hidden="true"></span><select aria-label="Skin tone">${toneNames.map((n,i)=>`<option value="${tones[i]}">${n}</option>`).join('')}<option value="all">All skin tones</option></select></label></div>
      <div class="emoji-categories" role="group" aria-label="Emoji categories">${Object.entries(categoryIcons).map(([name,glyph])=>`<button type="button" data-category="${esc(name)}" aria-label="${esc(name)}" title="${esc(name)}">${glyph}</button>`).join('')}</div>
      <div class="menu-label emoji-heading" aria-live="polite"></div><div class="emoji-scroll"><div class="emoji-grid"></div><button type="button" class="quiet-link emoji-more" hidden>Show more emoji</button></div>`;
    this.search=this.querySelector('input');
    this.tone=this.querySelector('select');
    this.tone.value=readPreference(key,'');
    this.search.oninput=()=>this.filter();
    this.tone.onchange=()=>{writePreference(key,this.tone.value);this.filter();};
    this.querySelector('.emoji-categories').onclick=e=>{
      const button=e.target.closest('[data-category]');if(!button)return;
      this.category=button.dataset.category;this.search.value='';this.filter();
    };
    this.querySelector('.emoji-more').onclick=()=>{const first=this.shown;this.appendBatch();this.querySelectorAll('.reaction-choice')[first]?.focus();};
    this.querySelector('.emoji-scroll').onscroll=e=>{
      const box=e.currentTarget;if(box.scrollHeight-box.scrollTop-box.clientHeight<45)this.appendBatch();
    };
    this.onkeydown=e=>{
      if(e.isComposing)return;
      const grid=this.querySelector('.emoji-grid'),buttons=Array.from(grid.children),index=buttons.indexOf(e.target);
      if(e.target===this.search && (e.key==='ArrowDown'||e.key==='Enter') && buttons.length){
        e.preventDefault();if(e.key==='Enter')buttons[0].click();else buttons[0].focus();return;
      }
      if(index<0)return;
      const stride=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-stride,ArrowDown:stride}[e.key];
      if(!delta)return;
      e.preventDefault();if(index+delta>=buttons.length)this.appendBatch();
      grid.children[Math.max(0,Math.min(grid.children.length-1,index+delta))]?.focus();
    };
    this.filter();
  }
  filter(){
    const query=this.search.value.trim().toLowerCase(),pasted=canonicalEmoji(query);
    const tone=this.tone.value;
    this.querySelector('.emoji-tone span').textContent='👋'+(tones.includes(tone)?tone:'');
    const words=query.split(/[\s_-]+/).filter(Boolean);
    if(pasted)this.results=[entries.get(pasted)];
    else if(!query && this.category===frequent){
      const stored=readPreference('daybook-emoji-recent-'+this.dataset.account,[]);
      const recent=Array.isArray(stored)?stored:[];
      this.results=[...new Set([...recent,...Object.keys(favorites),'😊','🔥','✅','🚀'])].map(e=>entries.get(e)).filter(Boolean);
    }else{
      this.results=catalog.filter(e=>{
        if(query)return words.every(word=>e.search.includes(word));
        if(e.group!==this.category)return false;
        if(tone==='all')return true;
        if(e.tones.length)return tone && e.tones.every(t=>t===tone);
        return !tone || !baseNames.has(groups[e.group]?.[e.emoji]);
      });
    }
    for(const tab of this.querySelectorAll('[data-category]'))tab.setAttribute('aria-pressed',String(!query && tab.dataset.category===this.category));
    this.querySelector('.emoji-heading').textContent=query?(this.results.length?'Search results':'No emoji found'):this.category;
    this.querySelector('.emoji-grid').replaceChildren();this.querySelector('.emoji-scroll').scrollTop=0;
    this.shown=0;this.appendBatch();
  }
  appendBatch(){
    const next=this.results.slice(this.shown,this.shown+batch);
    const grid=this.querySelector('.emoji-grid');
    grid.insertAdjacentHTML('beforeend',next.map(({emoji})=>{
      const name=esc(emojiName(emoji));
      return `<button type="button" class="reaction-choice" data-action="set-reaction" data-emoji="${emoji}" aria-label="${name}" title="${name}" aria-pressed="${emoji===this.dataset.selected}">${emoji}</button>`;
    }).join(''));
    this.shown+=next.length;this.querySelector('.emoji-more').hidden=this.shown>=this.results.length;
  }
  selectReaction(emoji){
    this.dataset.selected=emoji||'';
    for(const button of this.querySelectorAll('.reaction-choice'))button.setAttribute('aria-pressed',String(button.dataset.emoji===emoji));
  }
}
customElements.define('daybook-emoji-picker',DaybookEmojiPicker);
