import {getSaved,saveReport,clearSaved} from './storage.mjs';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,dp=2)=>v===null||v===undefined?'—':Number(v).toLocaleString('en-PK',{minimumFractionDigits:dp,maximumFractionDigits:dp});
const money=v=>'Rs '+fmt(v),date=v=>/^\d{8}$/.test(v)?new Date(`${v.slice(0,4)}-${v.slice(4,6)}-${v.slice(6,8)}T12:00:00`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'Not recorded';
let report=null,tab=null,page=1,filtered=[],busy=false,installPrompt=null,balancesVisible=false;const perPage=30;
let paymentSection='receivables',paymentAccount=null;
const paletteColors={classic:'#122b40',emerald:'#0c5e59',indigo:'#37376e',ocean:'#075b78',copper:'#7a4526'};
function applyAppearance(palette,mode){const chosenPalette=Object.hasOwn(paletteColors,palette)?palette:'classic',chosenMode=mode==='night'?'night':'day';document.documentElement.dataset.theme=chosenPalette;document.documentElement.dataset.mode=chosenMode;document.querySelector('meta[name="theme-color"]')?.setAttribute('content',chosenMode==='night'?'#101b2a':paletteColors[chosenPalette]);document.querySelectorAll('[data-theme-choice]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.themeChoice===chosenPalette)));document.querySelectorAll('[data-mode-choice]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.modeChoice===chosenMode)));try{localStorage.setItem('pos-reports-palette',chosenPalette);localStorage.setItem('pos-reports-mode',chosenMode)}catch{}}
try{applyAppearance(localStorage.getItem('pos-reports-palette')||'classic',localStorage.getItem('pos-reports-mode')||'day')}catch{applyAppearance('classic','day')}
function renderBalances(){
 const values=report?.summary;
 for(const [id,key] of [['dashboardReceivable','receivable'],['dashboardPayable','payable'],['dashboardStock','stockCost']]){
  $(id).textContent=values?(balancesVisible?money(values[key]):'••••••'):'—';
 }
 const label=balancesVisible?'Hide amounts':'Show amounts';
 $('toggleBalances').setAttribute('aria-pressed',String(balancesVisible));
 $('toggleBalances').setAttribute('aria-label',label+' on dashboard');
 $('balanceToggleLabel').textContent=label;

}
$('toggleBalances').onclick=()=>{balancesVisible=!balancesVisible;renderBalances()};
$('themeButton').onclick=()=>$('themeDialog').showModal();
document.querySelectorAll('[data-theme-choice]').forEach(button=>button.onclick=()=>applyAppearance(button.dataset.themeChoice,document.documentElement.dataset.mode));document.querySelectorAll('[data-mode-choice]').forEach(button=>button.onclick=()=>applyAppearance(document.documentElement.dataset.theme,button.dataset.modeChoice));
window.addEventListener('pageshow',()=>{balancesVisible=false;renderBalances()});
const labels={receivables:'Receivables',payables:'Payables',stock:'Stock report',payments:'Payment history',ledger:'Ledger'};
function setShareProgress(percent,title,message){
 const panel=$('shareProgress');if(!panel)return;
 panel.hidden=false;$('shareProgressTitle').textContent=title;$('shareProgressMessage').textContent=message;
 const safe=Math.max(0,Math.min(100,Math.round(percent)));$('shareProgressBar').style.width=safe+'%';$('shareProgressPercent').textContent=safe+'%';
}
function hideShareProgress(){const panel=$('shareProgress');if(panel)panel.hidden=true}
function notice(text,error=false){$('notice').textContent=text;$('notice').className=error?'error':'';$('notice').hidden=!text}
function noticeError(e){notice(e.message||String(e),true)}
function accountActivity(){
 return tab==='payments'||tab==='ledger';
}
function paymentParty(){
 return paymentSection==='payables'?'supplier':'customer';
}
function matchingPaymentAccounts(){
 const query=$('paymentAccountSearch').value.trim().toLowerCase();
 if(!query)return [];
 const terms=query.split(/\s+/);
 const list=(report?.[paymentSection]||[]).filter(account=>{
  const searchText=(account.name+' '+account.code).toLowerCase();
  return terms.every(term=>searchText.includes(term));
 });
 const exact=list.filter(account=>account.code.toLowerCase()===query||account.name.toLowerCase()===query);
 return exact.length?exact:list;
}
function renderPaymentAccountPicker(){
 const panel=$('paymentAccountMatches');
 if(paymentAccount){
  panel.innerHTML=`<p><strong>${esc(paymentAccount.name)}</strong> · ${esc(paymentAccount.code)}</p><button type="button" data-change-payment-account>Change ${paymentParty()}</button>`;
  return;
 }
 const matches=matchingPaymentAccounts();
 const visible=matches.slice(0,12);
 panel.innerHTML=visible.map(account=>`<button type="button" data-payment-account="${esc(account.code)}"><strong>${esc(account.name)}</strong> <small>${esc(account.code)}</small></button>`).join('');
 if(matches.length>visible.length)panel.innerHTML+='<p>Type more of the name to narrow the list.</p>';
 else if(!matches.length&&$('paymentAccountSearch').value.trim())panel.innerHTML=`<p>No matching ${paymentParty()}s.</p>`;
}
function paymentScope(){
 if(!paymentAccount)return [];
 return (report?.payments||[]).filter(row=>row.type===paymentParty()&&row.code===paymentAccount.code);
}
function ledgerScope(){
 if(!paymentAccount)return [];
 const invoices=(report.ledgerInvoices?.[paymentSection]||[]).filter(row=>row.code===paymentAccount.code);
 const from=report.ledgerWindow?.from||'';
 const payments=paymentScope().filter(row=>row.date>=from);
 return [...invoices.map(row=>({...row,entry:'invoice'})),...payments.map(row=>({...row,entry:'payment'}))];
}
function ledgerEntryName(row){
 if(row.entry==='payment')return paymentDirection(row);
 if(paymentParty()==='supplier')return row.amount<0?'Purchase credit / return':'Purchase bill';
 return row.amount<0?'Sales credit / return':'Sales invoice';
}
function filteredRows(){if(!report)return [];const q=$('search').value.trim().toLowerCase(),f=$('filter').value,company=$('company').value,min=Number($('minimum').value)||0,field=$('sort').value,dir=$('order').value==='asc'?1:-1;
 const payments=tab==='payments',ledger=tab==='ledger';
 const method=$('paymentMode').value;
 const from=$('paymentFrom').value.replaceAll('-',''),to=$('paymentTo').value.replaceAll('-','');
 return (ledger?ledgerScope():payments?paymentScope():report[tab]).filter(r=>{
  if(payments||ledger){
   if(payments&&method&&!r.modes.includes(method))return false;
   if(from&&r.date<from||to&&r.date>to)return false;
   const searchText=[r.name,r.code,r.voucher,r.bank,r.reference,r.note,...(r.items||[]).map(item=>item.name)].join(' ').toLowerCase();
   return q.split(/\s+/).every(term=>searchText.includes(term));
  }
  const value=tab==='stock'?r.packs:r.balance;
  if($('alphabet').value&&!r.name.trim().toUpperCase().startsWith($('alphabet').value))return false;
  const searchText=[r.name,r.code,r.phone,r.company].filter(Boolean).join(' ').toLowerCase();
  if(!q.split(/\s+/).every(term=>searchText.includes(term)))return false;
  if(tab==='stock'&&company&&r.company!==company)return false;
  if(f==='positive'&&!(value>0)||f==='negative'&&!(value<0)||f==='zero'&&value!==0)return false;
  if(f==='review'&&!(tab==='stock'?(r.movementDiff!==null&&r.movementDiff!==0)||r.packs===null||(r.packs>0&&r.cost<=0):r.difference!==null&&r.difference!==0))return false;
  if(tab!=='stock'&&Math.abs(value)<min)return false;return true;
 }).sort((a,b)=>{
  if((payments||ledger)&&field==='date')return dir*(a.date.localeCompare(b.date)||a.voucher.localeCompare(b.voucher,undefined,{numeric:true}));
  const av=payments&&field==='amount'?paymentAmount(a):a[field],bv=payments&&field==='amount'?paymentAmount(b):b[field];if(av===null)return bv===null?0:1;if(bv===null)return -1;return dir*(typeof av==='number'&&typeof bv==='number'?av-bv:String(av??'').localeCompare(String(bv??''),undefined,{numeric:true}));});
}
function isNumberColumn(index){return accountActivity()?index===4:tab==='stock'?index>=2:index===2||index===3}
function columns(){return tab==='ledger'?['Date','Reference','Transaction','Details','Amount (Rs)']:tab==='payments'?['Date','Supplier / customer','Transaction','Payment mode',$('paymentMode').value?'Amount in mode (Rs)':'Amount (Rs)','Voucher','Description']:tab==='stock'?['Item','Company','Packs','Units / pack','Avg cost / pack','Trade / pack','Stored disc. %','Cost value']:['Code',tab==='payables'?'Supplier':'Customer','Stored balance (Rs)','Invoice total (Rs)','Last invoice','Check'];}
function paymentDirection(r){return r.type==='supplier'?'Supplier payment':'Customer receipt'}
function paymentAmount(r){
 const mode=$('paymentMode').value;
 if(!mode)return r.amount;
 return (r.cashMode===mode?r.cash:0)+(r.bankMode===mode?r.bankAmount:0);
}
function paymentCells(r,interactive,index){
 const split=r.cash&&r.bankAmount?`<span class="subtext">Cash field: ${money(r.cash)} · Bank field: ${money(r.bankAmount)}</span>`:'';
 const bankDetails=[r.bank,r.reference&&((r.bankMode==='Cheque'?'Cheque no. ':'Ref. ')+r.reference),r.bankDate&&((r.bankMode==='Cheque'?'Cheque date ':'Bank date ')+date(r.bankDate))].filter(Boolean).join(' · ');
 const party=interactive?`<button type="button" class="name-button payment-party" data-payment-index="${index}" aria-label="Voucher details for ${esc(r.name)}, ${esc(r.voucher)}">${esc(r.name)} <span aria-hidden="true">›</span></button>`:`<strong>${esc(r.name)}</strong>`;
 return [date(r.date),`${party}<span class="subtext">${esc(r.code)}</span>`,
  paymentDirection(r)+(r.adjustment?'<span class="subtext">Negative entry / adjustment</span>':''),
  esc(r.modes.join(' + '))+`<span class="subtext">${esc(bankDetails)}</span>`,
  `<strong>${fmt(paymentAmount(r))}</strong>`+split,esc(r.voucher)||'—',esc(r.note)||'—'];
}
function ledgerCells(row,interactive,index){
 const reference=row.voucher||'—';
 const link=interactive?`<button type="button" class="name-button payment-party" data-ledger-index="${index}">${esc(reference)} <span aria-hidden="true">›</span></button>`:esc(reference);
 const detail=row.entry==='invoice'?[
  row.items.length?`${row.items.slice(0,2).map(item=>item.name).join(', ')}${row.items.length>2?' + '+(row.items.length-2)+' more':''}`:'',
  row.cash?'Cash on bill: '+money(row.cash):'',row.cheque?'Bank amount on bill: '+money(row.cheque):'',row.note
 ].filter(Boolean).join(' · '):[row.modes.join(' + '),row.bank,row.reference,row.note].filter(Boolean).join(' · ');
 return [date(row.date),link,ledgerEntryName(row),esc(detail)||'—',`<strong>${fmt(row.amount)}</strong>`];
}
function cells(r,interactive=true,index=0){if(tab==='ledger')return ledgerCells(r,interactive,index);if(tab==='payments')return paymentCells(r,interactive,index);const name=interactive?`<button class="name-button" data-code="${esc(r.code)}">${esc(r.name)}</button>`:esc(r.name);
 if(tab==='stock')return [`${name}<span class="subtext">${esc(r.code)} · ${esc(r.packing)}</span>`,esc(r.company),fmt(r.packs),fmt(r.packSize,0),fmt(r.cost),fmt(r.trade),fmt(r.discount),fmt(r.value)];
 const badge=r.difference===null?'<span class="badge">Unavailable</span>':r.difference!==0?'<span class="badge review">Review</span>':'<span class="badge">Matched</span>';
 return [esc(r.code),`${name}${r.phone?`<span class="subtext">${esc(r.phone)}</span>`:''}`,`<strong${r.balance<0?' class="negative"':''}>${fmt(r.balance)}</strong>`,`<strong>${fmt(r.invoiceTotal)}</strong><span class="subtext">${r.invoices?.length||0} unpaid invoice${(r.invoices?.length||0)===1?'':'s'}</span>`,date(r.lastDate),badge];
}
function tableHTML(rows,interactive=true){const c=columns();return `<thead><tr>${c.map((h,i)=>`<th class="${isNumberColumn(i)?'number':''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r,index)=>`<tr>${cells(r,interactive,index).map((v,i)=>`<td class="${isNumberColumn(i)?'number':''}">${v}</td>`).join('')}</tr>`).join('')}</tbody>`}
function render(){
 const section=accountActivity()?paymentSection:tab;
 const historyTitle=section==='payables'?'Supplier payments':'Customer receipts';
 $('reportPanel').hidden=tab===null;
 document.querySelectorAll('[data-tab]').forEach(button=>{
  const active=button.dataset.tab===section;
  button.classList.toggle('active',active);
  button.setAttribute('aria-pressed',String(active));
 });
 if(tab===null)return;
 const ledger=tab==='ledger';
 $('reportTitle').textContent=ledger?(section==='payables'?'Supplier ledger':'Customer ledger'):tab==='payments'?historyTitle:labels[tab];
 $('reportEyebrow').textContent=section==='stock'?'INVENTORY':section==='payables'?'SUPPLIER ACCOUNTS':'CUSTOMER ACCOUNTS';
 $('accountHistory').hidden=section==='stock';
 $('accountLedger').hidden=section==='stock'||accountActivity();
 $('accountHistory').textContent=accountActivity()?'Back to '+labels[section].toLowerCase():'View '+historyTitle.toLowerCase();
 const paymentView=accountActivity();
 const selectingAccount=paymentView&&!paymentAccount;
 $('paymentAccountPicker').hidden=!paymentView||!report;
 $('paymentAccountSearch').closest('label').hidden=Boolean(paymentAccount);
 $('reportFilters').hidden=selectingAccount&&Boolean(report);
 $('paymentActions').hidden=!paymentView||selectingAccount;
 $('reportSearch').hidden=selectingAccount;
 $('reportResults').hidden=selectingAccount;
 if(paymentView){
  const party=paymentParty();
  $('paymentAccountLabel').textContent='Find '+party;
  $('paymentAccountSearch').placeholder=(party==='supplier'?'Supplier':'Customer')+' name or account code';
  renderPaymentAccountPicker();
 }
 $('tableWrap').classList.toggle('payment-table',paymentView);
 $('newestPayments').setAttribute('aria-pressed',String($('sort').value==='date'&&$('order').value==='desc'));
 $('oldestPayments').setAttribute('aria-pressed',String($('sort').value==='date'&&$('order').value==='asc'));
 if(!report)return;
 filtered=filteredRows();const pages=Math.max(1,Math.ceil(filtered.length/perPage));page=Math.min(page,pages);
 const payments=tab==='payments';
 const paymentWindow=report.paymentWindow;
 $('resultCount').textContent=`${filtered.length.toLocaleString()} of ${(ledger?ledgerScope().length:payments?paymentScope().length:report[tab].length).toLocaleString()} ${ledger?'entries':payments?'vouchers':tab==='stock'?'items':'accounts'}`;
 if(ledger){
  const billed=filtered.reduce((sum,row)=>sum+(row.entry==='invoice'?row.amount:0),0);
  const settled=filtered.reduce((sum,row)=>sum+(row.entry==='payment'?row.amount:0),0);
  $('filteredTotal').textContent=paymentAccount?`${paymentAccount.name} · Net billed: ${money(billed)} · ${section==='payables'?'Payment':'Receipt'} vouchers: ${money(settled)}`:'';
  const window=report.ledgerWindow;
  const notes=[];
  if(window)notes.push(`Six-month window: ${date(window.from)} to ${date(window.to)}.`);
  if(report.ledgerInvoices?.[section]===null)notes.push('Invoice records are unavailable in this backup.');
  if(!report.paymentWindow)notes.push('Payment vouchers are unavailable in this backup.');
  notes.push('Cash or bank amounts recorded on a bill are shown on that bill. Voucher totals include separate vouchers only. Opening balances are excluded.');
  $('reportNote').textContent=paymentAccount&&Object.hasOwn(report,'ledgerInvoices')?notes.join(' '):'';
 }else if(payments){
  const total=filtered.reduce((sum,row)=>sum+paymentAmount(row),0);
  $('filteredTotal').textContent=(paymentAccount?paymentAccount.name+' · ':'')+'Net '+historyTitle.toLowerCase()+': '+money(total);
  $('reportNote').textContent=!selectingAccount&&paymentWindow?.to?`Six-month window: ${date(paymentWindow.from)} to ${date(paymentWindow.to)}. Payment modes reflect the voucher details. Negative entries reduce the total.`:'';
 }else{
  const total=filtered.reduce((a,r)=>a+(tab==='stock'?r.value||0:r.balance),0);
  $('filteredTotal').textContent=`Filtered ${tab==='stock'?'cost value':'stored balance'}: ${money(total)}`;
  $('reportNote').textContent=tab==='stock'?'Packs = stock units ÷ units per pack. Value uses stored average cost; not discounted again. Tap an item for purchase/sale discounts and raw fields.':`Stored ${tab==='payables'?'supplier':'customer'} balance is the POS ledger amount. Invoice total is the sum of that account’s unpaid invoice rows. “Review” means the figures differ; it does not change the stored balance.`;
 }
 $('empty').hidden=filtered.length>0;$('tableWrap').hidden=!filtered.length;$('pagination').hidden=!filtered.length;
 if(!filtered.length){
  if(ledger&&!Object.hasOwn(report,'ledgerInvoices'))$('empty').innerHTML='<h3>Reimport your backup to load the ledger</h3><p>Use the original ZIP file to add invoice history to your saved reports.</p>';
  else if(selectingAccount)$('empty').innerHTML=`<h3>Choose a ${paymentParty()}</h3><p>Search by name or account code to see their ${ledger?'ledger':paymentParty()==='supplier'?'payments':'receipts'}.</p>`;
  else if(payments&&!Object.hasOwn(report,'payments'))$('empty').innerHTML='<h3>Import your backup again</h3><p>Reimport the original ZIP to add payment history to the saved reports.</p>';
  else if(payments&&!paymentWindow)$('empty').innerHTML='<h3>Payment history unavailable</h3><p>This backup does not include the payment and receipt register.</p>';
  else $('empty').innerHTML='<h3>No matching records</h3><p>Try another search or change the filters.</p>';
 }
 const html=tableHTML(filtered.slice((page-1)*perPage,page*perPage));const temp=document.createElement('table');temp.innerHTML=html;$('tableHead').innerHTML=temp.tHead.innerHTML;$('tableBody').innerHTML=temp.tBodies[0].innerHTML;
 $('pageLabel').textContent=`Page ${page} of ${pages}`;$('prev').disabled=page<=1;$('next').disabled=page>=pages;
 $('exportButton').disabled=!filtered.length;$('printButton').disabled=!filtered.length;
}
function resetPaymentDates(){
 const window=tab==='ledger'?report?.ledgerWindow:report?.paymentWindow;
 for(const [id,key] of [['paymentFrom','from'],['paymentTo','to']]){
  const input=$(id);
  input.min=window?.from?.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')||'';
  input.max=window?.to?.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')||'';
  input.value=key==='from'?input.min:input.max;
 }
}
function changeTab(next){if(!Object.keys(labels).includes(next))throw Error('Unknown report');tab=next;if(!accountActivity())paymentAccount=null;page=1;$('search').value='';$('paymentAccountSearch').value='';$('alphabet').value='';$('minimum').value='';$('company').value='';$('companyLabel').hidden=tab!=='stock';const payments=accountActivity(),ledger=tab==='ledger';
 $('minimumLabel').hidden=tab==='stock'||payments;
 $('filterLabel').hidden=payments;
 $('alphabetLabel').hidden=payments;
 $('alphabetActions').hidden=payments;
 for(const id of ['paymentMode','paymentFrom','paymentTo'])$(id+'Label').hidden=!payments;
 $('paymentModeLabel').hidden=tab!=='payments';
 $('paymentMode').value='';resetPaymentDates();
 $('search').placeholder=ledger?'Invoice, item, voucher or description':payments?'Voucher, bank reference or description':tab==='stock'?'Medicine name, code or company':`${tab==='payables'?'Supplier':'Customer'} name, code or phone`;
 $('filter').innerHTML=tab==='stock'?'<option value="positive">In stock only</option><option value="all">All items</option><option value="zero">Out of stock</option><option value="negative">Negative stock</option><option value="review">Needs review</option>':'<option value="positive">Outstanding only</option><option value="all">All accounts</option><option value="negative">'+(tab==='payables'?'Advances only':'Credits only')+'</option><option value="zero">Zero balances</option><option value="review">Needs review</option>';
 $('sort').innerHTML=ledger?'<option value="date">Transaction date</option><option value="amount">Amount</option>':payments?'<option value="date">Payment date</option><option value="name">Party name</option><option value="amount">Amount</option>':tab==='stock'?'<option value="value">Cost value</option><option value="packs">Quantity (packs)</option><option value="name">Item name (alphabetical)</option><option value="company">Company</option><option value="trade">Trade price</option><option value="discount">Stored discount</option>':'<option value="balance">Balance amount</option><option value="name">Name (alphabetical)</option><option value="code">Account code</option><option value="lastDate">Last invoice date</option>';$('order').value='desc';updateOrderLabels();render();}
function setReport(next,source){report=next;if(accountActivity()&&paymentAccount)paymentAccount=report[paymentSection].find(account=>account.code===paymentAccount.code)||null;page=1;resetPaymentDates();const s=report.summary;
 renderBalances();
 $('backupMeta').textContent=`${report.filename} · Latest transaction ${date(report.asOf)}`;
 $('company').innerHTML='<option value="">All companies</option>'+[...new Set(report.stock.map(r=>r.company))].sort().map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
 $('clearButton').disabled=busy;$('storageStatus').textContent=source;
 const rc=report.receivables.filter(r=>r.difference!==null&&r.difference!==0).length,pc=report.payables.filter(r=>r.difference!==null&&r.difference!==0).length;
 $('checks').hidden=false;$('checkSummary').textContent=`Report notes · ${rc+pc} account differences · ${s.stockMismatches} stock movement differences`;
 $('checksBody').innerHTML=`<p>Customer credits: <strong>${money(s.customerCredits)}</strong> · Supplier advances: <strong>${money(s.supplierAdvances)}</strong>. Summary cards show positive balances without subtracting credits or advances.</p><p>Receivables use customer records (C); payables use supplier records (S). Both use stored TDBAL balances in MAST.DBF. ${rc} customer and ${pc} supplier balances differ from invoice AMOUNT minus PAID. “Last invoice” is the latest non-cancelled invoice/opening record, not a payment date or due date.</p><p>Stock uses OPSRB: opening + purchases − sales + returns + incoming − outgoing. Divide by ITEM.PKQTY for packs. Value = packs × ITEM.AVERAGE; the summary includes positive stock only. ${s.stockMismatches} items differ when purchase/sales movements are compared with item-level invoice quantities. This is a calculated backup report, not a physical stock count.</p><p>Stored discount displays ITEM.LDISC. Latest purchase and sale discounts come from their individual transaction lines and are available in item details. Fixed discount FDISC is preserved separately; its exact POS behavior is not assumed. Do not apply these discounts again to stored average cost.</p>${report.warnings.length?'<ul>'+report.warnings.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>':''}<p>Read ${report.files.length} database tables; skipped ${report.files.reduce((a,f)=>a+f.deleted,0).toLocaleString()} deleted records. Your original ZIP is not modified.</p>`;
 render();}
async function importFile(file,shared=false){
 if(shared)setShareProgress(38,'Reading shared backup','Opening the ZIP file…');if(busy||!file)return;if(!/\.zip$/i.test(file.name)){notice('Choose the actual .ZIP backup file, not a Google Drive link.',true);return}if(file.size>150*1024*1024){notice('Please choose a ZIP smaller than 150 MB.',true);return}
 busy=true;$('clearButton').disabled=true;$('importButton').disabled=true;notice('Reading your backup…');
 let worker;try{worker=new Worker('/worker.mjs?v=3',{type:'module'});const buffer=await file.arrayBuffer();const next=await new Promise((resolve,reject)=>{let stages=0;worker.onmessage=({data})=>{if(data.progress){stages++;if(shared)setShareProgress(Math.min(93,42+stages*6),'Analysing backup',data.progress);notice(data.progress)}if(data.error)reject(Error(data.error));if(data.report)resolve(data.report)};worker.onerror=()=>reject(Error('The backup reader could not start. Reload the app and try again.'));worker.postMessage({buffer,filename:file.name},[buffer])});
  let saved=true;try{await saveReport(next);try{localStorage.removeItem('pos-business-cleared')}catch{};navigator.storage?.persist?.().catch(()=>{})}catch{saved=false}
  setReport(next,saved?'Latest import saved on this device.':'Loaded for this session only; device storage is unavailable.');notice(saved?'Backup imported. Reports have been refreshed.':'Reports are ready, but this browser could not save them. Keep the ZIP to import again.',!saved);
  if(shared){setShareProgress(100,'Backup added','Your backup reports are ready.');setTimeout(hideShareProgress,850)}
 }catch(e){if(shared){setShareProgress(0,'Could not add backup',e.message||'Please try sharing the ZIP file again.');$('shareProgressBar').classList.add('error')}noticeError(e)}finally{worker?.terminate();busy=false;$('clearButton').disabled=!report;$('importButton').disabled=false;$('fileInput').value=''}
}
function invoiceQuantity(packs,pieces){
 return [[packs,'pack'],[pieces,'piece']].filter(([value])=>value).map(([value,label])=>
  `${fmt(value,0)} ${label}${Math.abs(value)===1?'':'s'}`
 ).join(' + ');
}
function invoiceItemHTML(item){
 const bonus=invoiceQuantity(item.bonusPacks,item.bonusPieces);
 const fields=[
  ['Quantity',invoiceQuantity(item.packs,item.pieces)||'0'],
  ['Bonus',bonus],['Rate',item.price!=null?money(item.price):''],
  ['Discount',Number(item.discount)?fmt(item.discount)+'%':''],
  ['Batch',item.batch],['Expiry',item.expiry&&(/^\d{8}$/.test(item.expiry)?date(item.expiry):item.expiry)]
 ].filter(([,value])=>value);
 return `<article class="invoice-item"><div class="invoice-item-title">
  <h3>${esc(item.name)}${item.code?`<small>Item ${esc(item.code)}</small>`:''}</h3>
  ${item.net!=null?`<span><small>Line net</small><strong>${money(item.net)}</strong></span>`:''}
 </div><dl>${fields.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></article>`;
}
function showLedgerInvoice(row){
 const fields=[
  [paymentParty()==='supplier'?'Supplier':'Customer',paymentAccount?.name||row.code],
  ['Invoice date',date(row.date)+(row.time?' · '+row.time:'')],
  ['Invoice total',money(row.amount)],
  ['Cash on bill',row.cash?money(row.cash):''],['Bank amount on bill',row.cheque?money(row.cheque):''],
 ].filter(([,value])=>value);
 const header=`<dl class="payment-detail-grid">${fields.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
 const note=row.note?`<p>${esc(row.note)}</p>`:'';
 const items=row.items.map(invoiceItemHTML).join('');
 const refresh=row.items.length&&!Object.hasOwn(row.items[0],'net')?'<p>Reimport the original ZIP to load rates, discounts and line amounts.</p>':'';
 $('detailTitle').textContent=ledgerEntryName(row)+' '+row.voucher;
 $('detailBody').innerHTML=header+note+(items?`<h3>Invoice items (${row.items.length})</h3>${refresh}<div class="invoice-items">${items}</div>`:'<p>No item lines recorded in this backup.</p>');
 $('detailBody').scrollTop=0;
 $('detailDialog').showModal();
}
function showPaymentDetails(row,selectedMode=false){
 if(!row)return;
 const items=[
  ['Payment date',date(row.date)],['Transaction',paymentDirection(row)],
  ['Voucher',row.voucher],['Account code',row.code],['Payment mode',row.modes.join(' + ')],
  ['Voucher amount',money(row.amount)],
 ];
 if(selectedMode&&$('paymentMode').value&&row.cash&&row.bankAmount)items.push(['Amount in selected mode',money(paymentAmount(row))]);
 if(row.cash&&row.bankAmount)items.push(['Cash field',money(row.cash)],['Bank field',money(row.bankAmount)]);
 if(row.bank)items.push(['Bank',row.bank]);
 if(row.reference)items.push([row.bankMode==='Cheque'?'Cheque number':'Bank reference',row.reference]);
 if(row.bankDate)items.push([row.bankMode==='Cheque'?'Cheque date':'Bank date',date(row.bankDate)]);
 if(row.adjustment)items.push(['Entry type','Negative entry / adjustment']);
 $('detailTitle').textContent=row.name;
 $('detailBody').innerHTML=`<dl class="payment-detail-grid">${items.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value||'—')}</dd></div>`).join('')}</dl><h3>Original description</h3><p class="payment-description">${esc(row.note||'No description recorded.')}</p>`;
 $('detailDialog').showModal();
}
function showDetails(code){
 const r=report[tab].find(x=>x.code===code);if(!r)return;$('detailTitle').textContent=r.name;
 if(tab==='stock'){
  const pairs=[['Item code',r.code],['Company',r.company],['Quantity (packs)',fmt(r.packs)],['Stock units',fmt(r.units)],['Units per pack',fmt(r.packSize,0)],['Packing',r.packing||'Not recorded'],['Average cost / pack',money(r.cost)],['Trade price / pack',money(r.trade)],['Retail price / pack',money(r.retail)],['Cost value',money(r.value)],['Stored discount (LDISC)',fmt(r.discount)+'%'],['Fixed discount field (FDISC)',fmt(r.fixedDiscount)],['Latest purchase discount',r.purchaseDiscount===null?'Not recorded':fmt(r.purchaseDiscount)+'%'],['Latest sale discount',r.saleDiscount===null?'Not recorded':fmt(r.saleDiscount)+'%'],['Last purchase',date(r.lastPurchase)],['Last sale',date(r.lastSale)],['Movement difference (units)',fmt(r.movementDiff)]];
  $('detailBody').innerHTML='<div class="detail-grid">'+pairs.map(([k,v])=>`<div><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join('')+'</div><details><summary>Original backup fields</summary><div class="raw-grid">'+Object.entries({...r.raw,...r.stockFields}).map(([k,v])=>`<div><b>${esc(k)}</b>${esc(v===''?'—':v)}</div>`).join('')+'</div></details>';$('detailDialog').showModal();return;
 }
 const type=tab==='payables'?'Supplier':'Customer',invoiceCount=r.invoices?.length||0,totalAmount=(r.invoices||[]).reduce((total,item)=>total+item.amount,0),totalPaid=(r.invoices||[]).reduce((total,item)=>total+item.paid,0),difference=r.difference||0;
 const accountSection=`<section class="account-overview"><p class="eyebrow">${type.toUpperCase()} ACCOUNT</p><div class="account-meta"><span>Code <strong>${esc(r.code)}</strong></span>${r.phone?`<span>Phone <strong>${esc(r.phone)}</strong></span>`:''}${r.address?`<span class="wide">Address <strong>${esc(r.address)}</strong></span>`:''}</div><div class="account-stats"><div><small>POS ledger balance</small><strong${r.balance<0?' class="negative"':''}>${money(r.balance)}</strong><span>Current account balance</span></div><div class="emphasis"><small>Pending on invoices</small><strong>${money(r.invoiceTotal)}</strong><span>${invoiceCount} unpaid invoice${invoiceCount===1?'':'s'}</span></div><div><small>Account adjustment</small><strong${difference!==0?' class="negative"':''}>${money(difference)}</strong><span>${difference===0?'Matches invoice rows':'Ledger difference'}</span></div></div></section>`;
 const invoiceSection=`<section class="invoice-section"><div class="invoice-heading"><div><p class="eyebrow">PENDING INVOICE HISTORY</p><h3>Invoices awaiting payment</h3><p>${invoiceCount?`${invoiceCount} open invoice${invoiceCount===1?'':'s'} · latest ${date(r.lastDate)}`:'No open invoices found'}</p></div><strong>Pending: ${money(r.invoiceTotal)}</strong></div>${invoiceCount?`<div class="invoice-table-wrap"><table class="invoice-table"><thead><tr><th>Invoice</th><th>Date</th><th>Type</th><th class="number">Invoice amount</th><th class="number">Paid</th><th class="number">Pending</th></tr></thead><tbody>${r.invoices.map(item=>`<tr><td><strong>${esc(item.number)}</strong><span class="invoice-status">Pending</span></td><td>${esc(date(item.date))}</td><td><span class="source-tag">${esc(item.source||'Invoice')}</span></td><td class="number">${fmt(item.amount)}</td><td class="number">${fmt(item.paid)}</td><td class="number"><strong class="pending-money">${fmt(item.remaining)}</strong></td></tr>`).join('')}</tbody><tfoot><tr><th colspan="3">Invoice history total</th><th class="number">${fmt(totalAmount)}</th><th class="number">${fmt(totalPaid)}</th><th class="number">${fmt(r.invoiceTotal)}</th></tr></tfoot></table></div>`:'<p class="invoice-empty">No direct unpaid invoice rows were found for this account.</p>'}</section>`;
 const historyLabel=tab==='payables'?'View this supplier’s payments':'View this customer’s receipts';
 $('detailBody').innerHTML=accountSection+`<button type="button" data-account-history="${esc(r.code)}">${historyLabel}</button> <button type="button" data-account-ledger="${esc(r.code)}">View account ledger</button>`+invoiceSection;$('detailDialog').showModal();
}
function csvCell(v){let s=String(v??'');if(/^[=+@\-\t\r]/.test(s)&&typeof v!=='number')s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
function exportCSV(){let headers,rows;if(tab==='ledger'){
 headers=['Date','Account code','Party','Transaction','Invoice or voucher','Amount (Rs)','Cash on bill (Rs)','Bank amount on bill (Rs)','Payment modes','Bank reference','Items','Description'];
 rows=filtered.map(row=>[date(row.date),row.code,paymentAccount.name,ledgerEntryName(row),row.voucher,row.amount,row.entry==='invoice'?row.cash:'',row.entry==='invoice'?row.cheque:'',row.modes?.join(' + ')||'',row.reference||'',row.items?.map(item=>item.name).join(', ')||'',row.note]);
 }else if(tab==='payments'){
 headers=['Date','Account code','Party','Transaction','Payment modes','Selected mode','Amount in selection (Rs)','Voucher total (Rs)','Cash field (Rs)','Bank field (Rs)','Voucher','Bank','Reference','Bank date','Description','Negative entry'];
 rows=filtered.map(r=>[date(r.date),r.code,r.name,paymentDirection(r),r.modes.join(' + '),$('paymentMode').value,paymentAmount(r),r.amount,r.cash,r.bankAmount,r.voucher,r.bank,r.reference,r.bankDate?date(r.bankDate):'',r.note,r.adjustment?'Yes':'']);
 }else if(tab==='stock'){headers=['Code','Item','Company','Packing','Packs','Stock units','Units per pack','Average cost','Trade price','Retail price','Stored discount LDISC','FDISC','Latest purchase discount','Latest sale discount','Cost value','Movement difference'];rows=filtered.map(r=>[r.code,r.name,r.company,r.packing,r.packs,r.units,r.packSize,r.cost,r.trade,r.retail,r.discount,r.fixedDiscount,r.purchaseDiscount,r.saleDiscount,r.value,r.movementDiff])}else{headers=['Code','Name','Stored balance Rs','Invoice total Rs','Unpaid invoice count','Phone','Address','Last invoice','Invoice calculation','Difference'];rows=filtered.map(r=>[r.code,r.name,r.balance,r.invoiceTotal,r.invoices?.length||0,r.phone,r.address,date(r.lastDate),r.calculated,r.difference])}const blob=new Blob(['\ufeff'+[headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`Nexus_Pulse_${tab==='payments'?(paymentSection==='payables'?'supplier_payments':'customer_receipts'):tab}_${report.asOf}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}
function printReport(){$('printArea').innerHTML=`<h1>Nexus Pulse · ${esc($('reportTitle').textContent)}</h1><p>${esc(report.filename)} · Latest transaction ${date(report.asOf)} · ${filtered.length} filtered records</p><p>${esc($('filteredTotal').textContent)}</p><p>${esc($('reportNote').textContent)}</p><table>${tableHTML(filtered,false)}</table>`;window.print()}
$('importButton').onclick=()=>$('fileInput').click();$('fileInput').onchange=e=>importFile(e.target.files[0]);document.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>{
 changeTab(button.dataset.tab);
 if(button.hasAttribute('data-report-shortcut')){
  $('reportPanel').scrollIntoView({block:'start'});
  $('reportTitle').focus({preventScroll:true});
 }
});
$('closeReport').onclick=()=>{
 const section=accountActivity()?paymentSection:tab;
 const shortcut=document.querySelector(`[data-report-shortcut][data-tab="${section}"]`);
 tab=null;
 render();
 shortcut?.focus();
};
function openAccountActivity(view,account=null){
 paymentSection=tab;
 paymentAccount=account;
 changeTab(view);
 if(account)$('reportTitle').focus();
 else if(report)$('paymentAccountSearch').focus();
}
$('accountHistory').onclick=()=>{
 if(accountActivity()){changeTab(paymentSection);return}
 openAccountActivity('payments');
};
$('accountLedger').onclick=()=>openAccountActivity('ledger');
$('detailBody').onclick=event=>{
 const button=event.target.closest('[data-account-history],[data-account-ledger]');
 if(!button)return;
 const isLedger=button.dataset.accountLedger!==undefined;
 const account=report[tab].find(row=>row.code===(isLedger?button.dataset.accountLedger:button.dataset.accountHistory));
 if(!account)return;
 $('detailDialog').close();
 openAccountActivity(isLedger?'ledger':'payments',account);
};
function selectPaymentAccount(account){
 if(!account)return;
 paymentAccount=account;
 $('search').value='';
 page=1;
 render();
 $('reportTitle').focus({preventScroll:true});
}
$('paymentAccountSearch').addEventListener('input',renderPaymentAccountPicker);
$('paymentAccountPicker').onsubmit=event=>{
 event.preventDefault();
 const matches=matchingPaymentAccounts();
 if(matches.length===1)selectPaymentAccount(matches[0]);
 else if(matches.length>1)$('paymentAccountMatches').querySelector('button')?.focus();
};
$('paymentAccountMatches').onclick=event=>{
 const choice=event.target.closest('[data-payment-account]');
 if(choice){
  selectPaymentAccount(report[paymentSection].find(account=>account.code===choice.dataset.paymentAccount));
  return;
 }
 if(!event.target.closest('[data-change-payment-account]'))return;
 paymentAccount=null;
 $('paymentAccountSearch').value='';
 $('search').value='';
 page=1;
 render();
 $('paymentAccountSearch').focus();
};
$('reportSearch').onsubmit=event=>{
 event.preventDefault();
 if(!$('search').value.trim())return;
 $('search').blur();
 $('reportResults').focus({preventScroll:true});
 $('reportResults').scrollIntoView({block:'start'});
};
for(const id of ['search','filter','sort','order','company','minimum','alphabet','paymentMode','paymentFrom','paymentTo'])$(id).addEventListener(id==='search'||id==='minimum'?'input':'change',()=>{page=1;render()});$('prev').onclick=()=>{page--;render()};$('next').onclick=()=>{page++;render()};$('tableBody').onclick=e=>{
 const entry=e.target.closest('[data-ledger-index]');
 if(tab==='ledger'&&entry){
  const row=filtered[(page-1)*perPage+Number(entry.dataset.ledgerIndex)];
  if(row?.entry==='invoice')showLedgerInvoice(row);
  else if(row)showPaymentDetails(row);
  return;
 }
 const payment=e.target.closest('[data-payment-index]');
 if(tab==='payments'&&payment){showPaymentDetails(filtered[(page-1)*perPage+Number(payment.dataset.paymentIndex)],true);return}
 const b=e.target.closest('[data-code]');if(b)showDetails(b.dataset.code);
};$('exportButton').onclick=exportCSV;$('printButton').onclick=printReport;$('helpButton').onclick=()=>$('helpDialog').showModal();document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());$('clearButton').onclick=async()=>{
 if(busy||!report)return;
 if(!confirm('Clear all imported data? All reports and the saved backup will be removed from this browser. Your original ZIP file stays unchanged.'))return;
 busy=true;$('clearButton').disabled=true;$('importButton').disabled=true;
 try{
  await clearSaved();
  if('caches' in window)await caches.delete('pos-business-incoming');
  try{localStorage.removeItem('pos-business-cleared')}catch{}
  report=null;filtered=[];balancesVisible=false;
  $('tableHead').innerHTML='';$('tableBody').innerHTML='';$('printArea').innerHTML='';$('detailBody').innerHTML='';$('checksBody').innerHTML='';
  const target=new URL(location.href);target.searchParams.delete('shared');target.hash='';
  location.replace(target.href);
 }catch(e){noticeError(Error('Could not finish clearing saved data. Please try Clear all data again.'));busy=false;$('clearButton').disabled=!report;$('importButton').disabled=false}
};

const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function updateInstallButton(){$('installButton').textContent=standalone()?'App installed':'Install app'}
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;updateInstallButton()});
window.addEventListener('appinstalled',()=>{installPrompt=null;updateInstallButton()});
$('installButton').onclick=async()=>{
 if(installPrompt){try{const prompt=installPrompt;await prompt.prompt();await prompt.userChoice;installPrompt=null;updateInstallButton();return}catch{installPrompt=null}}
 $('installStatus').textContent=standalone()?'You are already using the installed app.':'If no install prompt appears, open the link directly in Chrome and use its menu.';
 $('installDialog').showModal();
};
updateInstallButton();
window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>{e.preventDefault();importFile(e.dataTransfer.files[0])});
async function takeShared(){
 if(!new URL(location.href).searchParams.has('shared'))return false;
 setShareProgress(8,'Opening shared backup','Receiving the ZIP file from the other app…');
 try{
  const cache=await caches.open('pos-business-incoming');let response;
  for(let attempt=0;attempt<180;attempt++){
   response=await cache.match('/incoming-backup');
   if(response)break;
   const sharedError=await cache.match('/incoming-error');
   if(sharedError){const message=await sharedError.text();await cache.delete('/incoming-error');throw Error(message||'Shared file could not be received.')}
   const percent=Math.min(30,8+Math.floor(attempt/6));
   setShareProgress(percent,'Opening shared backup','Receiving the ZIP file from the other app…');
   await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(!response)throw Error('The shared file did not arrive. Please try sharing the ZIP again.');
  setShareProgress(34,'Shared backup received','Preparing it for analysis…');
  const name=response.headers.get('X-Filename')||'Shared-backup.zip';
  const file=new File([await response.blob()],decodeURIComponent(name),{type:'application/zip'});
  await cache.delete('/incoming-backup');history.replaceState(null,'','/');await importFile(file,true);return true;
 }catch(e){setShareProgress(0,'Could not add backup',e.message||'Please try sharing the ZIP file again.');$('shareProgressBar').classList.add('error');noticeError(e);return false}
}
async function init(){
 if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
 let saved;try{saved=await getSaved()}catch{notice('Device storage is unavailable; imports will last for this session only.',true)}
 if(saved?.schema===2)setReport(saved,'Latest backup saved on this device · Reloading keeps your data.');else if(saved)notice('Import your backup once to load invoice details.');
 await takeShared();
}

init();
const ctx = document.modelContext;
if (ctx?.registerTool) {
 const tool = {
  name: 'filter_pos_report',
  description: 'Select and filter the visible report without modifying POS data.',
  inputSchema: {type:'object',properties:{report:{type:'string',enum:['receivables','payables','stock']},search:{type:'string'},order:{type:'string',enum:['asc','desc']}},required:['report'],additionalProperties:false},
  annotations: {readOnlyHint:false,untrustedContentHint:true},
  execute(input) {
   if (!input || !tool.inputSchema.properties.report.enum.includes(input.report) || (input.search!==undefined && typeof input.search!=='string') || (input.order!==undefined && !['asc','desc'].includes(input.order))) throw Error('Invalid report filter');
   if (!report) throw Error('Import a backup first');
   changeTab(input.report);
   if(input.search!==undefined) $('search').value=input.search;
   if(input.order) $('order').value=input.order;
   render();
   return {report:tab,count:filtered.length,backup:report.filename,firstRows:filtered.slice(0,5).map(r=>({name:r.name,balance:r.balance,packs:r.packs,value:r.value}))};
  }
 };
 try { Promise.resolve(ctx.registerTool(tool)).catch(()=>{}); } catch {}
}

function sortPaymentsByDate(order){
 $('sort').value='date';
 $('order').value=order;
 page=1;
 updateOrderLabels();
 render();
}
$('newestPayments').onclick=()=>sortPaymentsByDate('desc');
$('oldestPayments').onclick=()=>sortPaymentsByDate('asc');
$('resetPaymentFilters').onclick=()=>changeTab(tab);

function sortByName(order){$('sort').value='name';$('order').value=order;page=1;updateOrderLabels();render()}
function updateOrderLabels(){const field=$('sort').value,alpha=['name','company','code'].includes(field);$('order').options[0].textContent=alpha?'Z–A':field==='date'?'Newest first':'Highest first';$('order').options[1].textContent=alpha?'A–Z':field==='date'?'Oldest first':'Lowest first'}
$('nameAsc').onclick=()=>sortByName('asc');$('nameDesc').onclick=()=>sortByName('desc');
$('sort').addEventListener('change',()=>{if($('sort').value==='name')$('order').value='asc';updateOrderLabels();page=1;render()});
updateOrderLabels();
