// Give every data table a wrapper and phone cards, including tables in dynamically rendered modals.
// On desktop a page with one table fits the screen: the rows scroll inside the box, not the page.
import {cardifyTable} from './table-cards.js';
// Below this the box is too small to read, so the page is left to scroll.
const MIN_BOX=240;
// Sizes the box to end where the screen does: grows into free space, shrinks when the page overflows.
export function fitTableToPage(root=document){
  const wraps=root.querySelectorAll('#app-content .table-wrap'),view=root.defaultView;
  const scrolled=[...wraps].map(wrap=>wrap.scrollTop);
  for(const wrap of wraps)if(wrap.style.maxHeight)wrap.style.maxHeight='';
  // Pages with several tables are long by nature and keep the stylesheet's limit.
  if(wraps.length===1&&view.matchMedia('(min-width:769px)').matches){
    const [wrap]=wraps,page=root.documentElement,content=wrap.closest('#app-content');
    const bottoms=[...content.children].filter(el=>el.offsetHeight)
      .map(el=>el.getBoundingClientRect().bottom+parseFloat(view.getComputedStyle(el).marginBottom));
    const free=page.clientHeight-view.scrollY-Math.max(...bottoms)-parseFloat(view.getComputedStyle(content).paddingBottom);
    const height=Math.floor(wrap.offsetHeight+free);
    if(height>=MIN_BOX){
      wrap.style.maxHeight=height+'px';
      const excess=page.scrollHeight-page.clientHeight;
      if(excess>0&&wrap.offsetHeight-excess>=MIN_BOX)wrap.style.maxHeight=wrap.offsetHeight-excess+'px';
    }
  }
  wraps.forEach((wrap,i)=>{wrap.scrollTop=scrolled[i];});
}
export function installTableScrolling(root=document){
  let scheduled=false;
  const scan=()=>{
    scheduled=false;
    for(const table of root.querySelectorAll('table')){
      // Certificates and the dental record are printable documents: their tables (tooth charts,
      // accomplishment, treatment log) are paper forms, not data tables to scroll or turn into cards.
      if(table.closest('.cert-paper,.drd,[data-print-document]'))continue;
      // Reuse established scroll containers; add one only for previously unwrapped data tables.
      if(!table.closest('.table-wrap,.cert-table-wrap')){const wrap=root.createElement('div');wrap.className='table-wrap';table.before(wrap);wrap.append(table);}
      cardifyTable(table);
    }
    fitTableToPage(root);
  };
  const schedule=()=>{if(!scheduled){scheduled=true;requestAnimationFrame(scan);}};
  const observer=new MutationObserver(schedule);
  observer.observe(root.body,{childList:true,subtree:true});scan();
  root.defaultView.addEventListener('resize',schedule);
  return ()=>{observer.disconnect();root.defaultView.removeEventListener('resize',schedule);};
}
