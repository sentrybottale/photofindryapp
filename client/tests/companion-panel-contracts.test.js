'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./helpers/companion-panel-harness');

test('advanced pages isolate only the app underlay and restore its prior inert state and focus', async () => {
  const ui = harness();
  const opener = ui.document.createElement('button'); const blocked = ui.document.createElement('section'); blocked.inert = true;
  ui.app.append(opener, blocked); opener.focus();
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const panel = ui.all().find((node) => node.id === 'advanced-panel');
    assert.equal(opener.inert, true); assert.equal(blocked.inert, true);
    assert.equal(panel.inert, false); assert.equal(ui.app.inert, false);
    const nested = ui.document.createElement('dialog'); ui.document.body.append(nested); nested.showModal();
    assert.equal(nested.inert, false, 'Body-level native dialogs remain usable');
    await ui.window.PhotoFindryPanels.show('people');
    await ui.findButton('Back to photos').click();
    assert.equal(opener.inert, false); assert.equal(blocked.inert, true);
    assert.equal(ui.document.activeElement, opener);
    await ui.window.PhotoFindryPanels.show('sources');
    ui.emit('photofindry:session', { connected: false });
    assert.equal(opener.inert, false); assert.equal(blocked.inert, true);
    assert.equal(ui.document.activeElement, opener);
  } finally { await ui.close(); }
});

test('panel navigation stays enabled across repeated clicks, closing and reopening', async () => {
  const ui = harness();
  const opener = ui.document.createElement('button'); ui.app.append(opener); opener.focus();
  const labels = ['Files', 'People', 'Library cleanup', 'Backups & archives', 'Photo improvement'];
  try {
    for (let round = 0; round < 2; round += 1) {
      await ui.window.PhotoFindryPanels.show('sources');
      for (const label of [...labels, ...labels.toReversed()]) {
        await ui.findButton(label).click();
        assert.equal(ui.findButton(label).attributes['aria-current'], 'page', label);
        for (const navigation of [...labels, 'Back to photos']) {
          assert.equal(ui.findButton(navigation).disabled, false, `${navigation} remains usable after ${label}`);
        }
      }
      await ui.findButton('Back to photos').click();
      assert.equal(ui.all().find(node => node.id === 'advanced-panel').hidden, true);
      assert.equal(opener.inert, false);
      assert.equal(ui.document.activeElement, opener);
      assert.equal(ui.findButton('Back to photos').disabled, false);
    }
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('navigation can leave a pending People read and ignores its stale completion or failure', async () => {
  for (const fails of [false, true]) {
    let settle;
    const pending = new Promise((resolve, reject) => { settle = fails ? reject : resolve; });
    const ui = harness({}, { browsePeople: () => pending });
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      const opening = ui.findButton('People').click();
      assert.equal(ui.findButton('People').disabled, false, 'a slow People read cannot lock navigation');
      await ui.findButton('Backups & archives').click();
      assert.equal(ui.findButton('Backups & archives').attributes['aria-current'], 'page');
      const content = ui.all().find(node => node.className === 'pfp-body');
      const before = content.textContent;
      settle(fails ? new Error('Old People request failed') : { peoplePage: { photoIds: [], total: 0 }, peoplePhotos: [] });
      await opening;
      assert.equal(content.textContent, before, 'old People response must not repaint the active panel');
      assert.deepEqual(ui.errors, []);
      await ui.findButton('Back to photos').click();
      await ui.window.PhotoFindryPanels.show('portability');
      await ui.findButton('Back to photos').click();
      assert.equal(ui.all().find(node => node.id === 'advanced-panel').hidden, true);
    } finally { settle(fails ? new Error('Cancelled fixture') : {}); await ui.close(); }
  }
});

test('a failed People read remains navigable and can recover using Refresh people', async () => {
  let attempts = 0;
  const ui = harness({}, { browsePeople: () => {
    if (++attempts === 1) throw new Error('People read unavailable');
    return { peoplePage: { photoIds: [], total: 0 }, peoplePhotos: [] };
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    await ui.findButton('People').click();
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /People read unavailable/);
    assert.equal(ui.findButton('People').disabled, false);
    await ui.findButton('Refresh people').click();
    assert.equal(attempts, 2);
    assert.equal(ui.all().some(node => node.className === 'pfp-problem'), false);
    await ui.findButton('Files').click();
    await ui.findButton('People').click();
    await ui.findButton('Back to photos').click();
    assert.equal(ui.all().find(node => node.id === 'advanced-panel').hidden, true);
  } finally { await ui.close(); }
});

test('automatic improvement saves native scheduling fields without starting a job', async () => {
  const ui = harness({ improvementPreferences: { enabled: true, interleave: true, mode: 'overnight', start: '22:00', end: '07:00' } });
  try {
    await ui.window.PhotoFindryPanels.show('improvement');
    ui.field('From').value = '23:15'; ui.field('Until').value = '06:45';
    await ui.findButton('Save automatic improvement').click();
    assert.deepEqual(ui.calls.filter(call => !call.action.startsWith('/api/')), [{ action: 'configureImprovement', params: { enabled: true, interleave: true, mode: 'overnight', start: '23:15', end: '06:45' } }]);
    assert(!ui.calls.some(call => ['enqueueJob', 'startModel'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('source name draft survives a terminal job snapshot after focus moves to Save', async () => {
  const ui = harness({ jobs: { jobs: [{ id: 'job', state: 'running', kind: 'tagging' }] } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    const name = ui.field('Source name'); name.value = 'My unsaved source'; await name.fire('input');
    ui.findButton('Save name').focus();
    ui.state.jobs.jobs[0].state = 'completed'; ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(ui.field('Source name').value, 'My unsaved source');
    await ui.findButton('Save name').click();
    assert(ui.calls.some((call) => call.action === 'renameSource' && call.params.label === 'My unsaved source'));
  } finally { await ui.close(); }
});

test('named-person routing uses the requested person ID, and archive labels cannot become URLs', async () => {
  const ui = harness({ people: { people: [{ id: 'person-a', name: 'Alex', count: 0 }], faces: [] } });
  try {
    await ui.window.PhotoFindryPanels.show('people', { personId: 'person-a' });
    assert(ui.calls.some((call) => call.action === 'browsePeople' && call.params.personId === 'person-a'));
    await ui.window.PhotoFindryPanels.show('sources');
    ui.field('Open a saved archive label').value = 'https://photofindry.com/anything';
    const before = ui.calls.length; await ui.findButton('Open saved source').click();
    assert.equal(ui.calls.length, before);
    assert.match(ui.errors.at(-1), /complete archive UUID/);
  } finally { await ui.close(); }
});

test('People keeps a saved multi-folder face scope until an explicit confirmed replacement', async () => {
  const ui = harness({ facePreferences: { enabled: true, scope: 'folders', scopeIds: ['scope-a', 'scope-b'] },
    folders: [{ scopeId: 'scope-a', name: 'Family' }, { scopeId: 'scope-b', name: 'Trips' }] });
  try {
    await ui.window.PhotoFindryPanels.show('people');
    const choice = ui.field('Automatic discovery scope');
    assert.equal(choice.value, 'saved-folders');
    assert.match(choice.textContent, /Current saved folder scope · 2 folders/);
    assert.equal(ui.findButton('Apply discovery scope').disabled, true);
    assert(!ui.calls.some((call) => call.action === 'configureFaceScan'));
    choice.value = 'new'; await choice.fire('change');
    assert.equal(ui.findButton('Apply discovery scope').disabled, false);
    const applying = ui.findButton('Apply discovery scope').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert(!ui.calls.some((call) => call.action === 'configureFaceScan'), 'choosing another scope must still wait for the review');
    await ui.findButton('Apply scope').click();
    await applying;
    assert.deepEqual(ui.calls.filter((call) => call.action === 'configureFaceScan'), [
      { action: 'configureFaceScan', params: { enabled: true, scope: 'new', scopeIds: [] } },
    ]);
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('People shows an existing single-folder scan scope instead of silently selecting new photos', async () => {
  const ui = harness({ facePreferences: { enabled: true, scope: 'folders', scopeIds: ['scope-a'] },
    folders: [{ scopeId: 'scope-a', name: 'Family' }] });
  try {
    await ui.window.PhotoFindryPanels.show('people');
    assert.equal(ui.field('Automatic discovery scope').value, 'scope-a');
    assert.equal(ui.findButton('Apply discovery scope').disabled, true);
    assert(!ui.calls.some((call) => call.action === 'configureFaceScan'));
  } finally { await ui.close(); }
});

test('a restored library drops prior source drafts and confirmation context', async () => {
  const ui = harness();
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const name = ui.field('Source name'); name.value = 'Uncommitted old-library name'; await name.fire('input');
    ui.emit('photofindry:library-restored');
    ui.state.sources[0].label = 'Restored source name';
    await ui.window.PhotoFindryPanels.show('sources');
    assert.equal(ui.field('Source name').value, 'Restored source name');
    assert(!ui.calls.some((call) => call.action === 'renameSource'));
  } finally { await ui.close(); }
});

test('same-filename recovery candidates show distinct locations and confirm only the chosen native ID', async () => {
  const ui = harness({}, { sourceDetails: {
    canUndo: false, offset: 0, totalCount: 1,
    candidates: [{ filename: 'photo.jpg', photoId: 'saved-photo', candidates: [
      { id: 'candidate-a', pathLabel: 'photo.jpg', locationLabel: '/Disk A/Photos/photo.jpg', reason: 'Possible original' },
      { id: 'candidate-b', pathLabel: 'photo.jpg', locationLabel: '/Disk B/Photos/photo.jpg', reason: 'Possible original' },
    ] }],
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const labels = ui.all().map((node) => node.textContent).join('\n');
    assert.match(labels, /\/Disk A\/Photos\/photo.jpg/); assert.match(labels, /\/Disk B\/Photos\/photo.jpg/);
    const pending = ui.findButton('Confirm this original').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const dialog = ui.all().find((node) => node.tagName === 'DIALOG');
    assert.match(dialog.textContent, /\/Disk A\/Photos\/photo.jpg/);
    assert(!ui.calls.some((call) => call.action === 'confirmSourceMatch'));
    await ui.findButton('Confirm original').click(); await pending;
    assert.deepEqual(ui.calls.find((call) => call.action === 'confirmSourceMatch').params, {
      sourceId: ui.state.sources[0].id, photoId: 'saved-photo', candidateId: 'candidate-a',
    });
  } finally { await ui.close(); }
});

test('permanent deletion needs a frozen native preparation and a separate acknowledged confirmation', async () => {
  const ui = harness({}, {
    cleanupRemoved: { items: [{ photo: { id: 'removed-a', name: 'Saved photo' }, eligible: true }], totalCount: 1, offset: 0 },
    prepareRemovedDeletion: { id: 'frozen-deletion-1', count: 1, expiresAt: '2099-01-01T00:00:00Z' },
  });
  try {
    await ui.window.PhotoFindryPanels.show('removed');
    const entry = ui.all().find((node) => node.tagName === 'LABEL' && node.textContent === 'Select entry').children[0];
    entry.checked = true; await entry.click();
    const pending = ui.findButton('Delete selected permanently…').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert(ui.calls.some((call) => call.action === 'prepareRemovedDeletion' && JSON.stringify(call.params.photoIds) === '["removed-a"]'));
    assert(!ui.calls.some((call) => call.action === 'deleteRemovedEntries'));
    const approval = ui.findButton('Delete permanently'); assert.equal(approval.disabled, true);
    const acknowledgement = ui.all().find((node) => node.tagName === 'LABEL' && node.textContent.includes('I understand this permanently deletes')).children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change');
    await approval.click(); await pending;
    const deletion = ui.calls.find((call) => call.action === 'deleteRemovedEntries');
    assert.deepEqual(deletion.params, { deletionId: 'frozen-deletion-1', confirmed: true });
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('photo-context People edits only the opened off-page face, not gallery selection', async () => {
  const face={id:'face-offpage',photoId:'offpage',personId:'person-a',assignmentSource:'manual',ageBand:'adult',fingerprint:'pixels',model:'face-v1',box:[0,0,1,1]};
  const ui=harness({people:{people:[{id:'person-a',name:'Alex'},{id:'person-b',name:'Sam'}],faces:[],canUndo:true}}, {'/api/photo':()=>({id:'offpage',name:'Outside current page.jpg',faces:[face],personNames:['Alex']}),selectedIDs:()=>['unrelated-gallery-photo']});
  try {
    await ui.window.PhotoFindryPanels.show('people',{photoId:'offpage'});
    const naming=ui.findButton('Change this face’s name or age…').click();
    ui.field('Existing person').value='person-b';ui.field('Your age label (optional)').value='child';
    await ui.findButton('Save confirmed name').click();await naming;
    assert.deepEqual(ui.calls.find(c=>c.action==='assignPerson').params,{faceIds:['face-offpage'],name:'',personId:'person-b',ageBand:'child'});
    assert(!('photoId' in ui.calls.find(c=>c.action==='assignPerson').params), 'Naming a face must not create an independent photograph-level label.');
    await ui.findButton('Scan faces in this photograph').click();assert.deepEqual(ui.calls.find(c=>c.action==='enqueueJob').params,{kind:'faces',params:{photoIds:['offpage']}});
    assert(!ui.calls.some(c=>c.action==='browsePeople'));assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('a changed face assignment cannot be overwritten by an old confirmation', async () => {
  let owner='person-a';const face=()=>({id:'f',photoId:'p',personId:owner,fingerprint:'pixels',model:'face-v1',box:[0,0,1,1]});
  const ui=harness({people:{people:[{id:'person-a',name:'Alex'},{id:'person-b',name:'Sam'}]}},{'/api/photo':()=>({id:'p',faces:[face()]})});
  try {
    await ui.window.PhotoFindryPanels.show('people',{photoId:'p'});const naming=ui.findButton('Change this face’s name or age…').click();owner='person-b';await ui.findButton('Save confirmed name').click();await naming;
    assert(!ui.calls.some(c=>c.action==='assignPerson'));assert(ui.errors.some(e=>e.includes('face changed')));
  } finally {await ui.close();}
});

test('archived sources expose attachment instead of active mutations and metadata-only sources hide image actions',async()=>{
  const archived=harness({sources:[{id:'source-a',label:'Archived',mode:'archived',roots:[{id:'root-a',label:'Old folder'}]}]});
  try{await archived.window.PhotoFindryPanels.show('sources');assert(archived.findButton('Inspect & attach archive…'));assert(!archived.all().some(n=>n.tagName==='BUTTON'&&['Save name','Read camera & location metadata','Show folder in Finder','Confirm this original'].includes(n.textContent)));}finally{await archived.close();}
  const details={candidates:[{photoId:'p',filename:'one.jpg',candidates:[{id:'c',locationLabel:'Saved path'}]}]};
  const metadata=harness({sources:[{id:'source-a',label:'Metadata only',mode:'metadata',accessOriginals:false,roots:[]}]},{sourceDetails:details});
  try{await metadata.window.PhotoFindryPanels.show('sources');assert(!metadata.all().some(n=>n.tagName==='BUTTON'&&['Preview candidate','Show candidate in Finder','Read camera & location metadata'].includes(n.textContent)));}finally{await metadata.close();}
});

test('candidate viewing and source metadata actions use explicit native IDs, and discovery is not tagging',async()=>{
  const ui=harness({}, {sourceDetails:{candidates:[{photoId:'p',filename:'one.jpg',candidates:[{id:'candidate-a',locationLabel:'Chosen candidate'}]}]},'/api/source-candidate-preview':()=>new Blob(['safe prepared fixture'],{type:'image/jpeg'})});
  try{await ui.window.PhotoFindryPanels.show('sources');await ui.findButton('Preview candidate').click();await ui.findButton('Show candidate in Finder').click();
    const sourceId=ui.state.sources[0].id;assert.deepEqual(ui.calls.find(c=>c.action==='/api/source-candidate-preview').params,{sourceId,photoId:'p',candidateId:'candidate-a'});assert.deepEqual(ui.calls.find(c=>c.action==='revealSourceCandidate').params,{sourceId,photoId:'p',candidateId:'candidate-a'});
    await ui.findButton('Read camera & location metadata').click();assert.deepEqual(ui.calls.find(c=>c.action==='enqueueJob').params,{kind:'metadata',params:{sourceId,force:true}});
    await ui.findButton('Rescan folder').click();assert.deepEqual(ui.calls.find(c=>c.action==='checkSources').params,{sourceId,automatic:false});assert.deepEqual(ui.calls.find(c=>c.action==='discoverFolders').params,{recursive:true});assert(!ui.calls.some(c=>c.action==='enqueueJob'&&c.params.kind==='tagging'));
  }finally{await ui.close();}
});

test('one Rescan checks a source\'s saved originals and finds its new photographs; missing review appears only when there is something to review',async()=>{
  const recovery={version:1,phase:'ready',action:'none',title:'Originals connected',message:'Verified originals are ready.'};
  const source={id:'work',label:'Work',photoCount:9,status:'available',automaticLifecycleVersion:1,missing:0,roots:[
    {id:'root-a',label:'Drive A',scopeId:'scope-a',status:'available',selected:true,missing:0,recovery},
    {id:'root-b',label:'Drive B',scopeId:'scope-b',status:'offline',selected:true,missing:0,recovery:{...recovery,phase:'waiting'}}]};
  const ui=harness({sources:[source]});
  const labels=()=>ui.all().filter(n=>n.tagName==='BUTTON').map(n=>n.textContent);
  try{await ui.window.PhotoFindryPanels.show('sources');
    for(const retired of ['Check now','Check locations','Find new photographs','Review missing'])assert(!labels().includes(retired),retired);
    assert(!labels().some(label=>/missing/i.test(label)),'Nothing is missing, so there is nothing to review');
    await ui.findButton('Rescan folder').click();
    assert.deepEqual(ui.calls.find(c=>c.action==='retrySourceObservation').params,{sourceId:'work',rootId:'root-a'});
    assert.deepEqual(ui.calls.filter(c=>c.action==='discoverFolders').map(c=>c.params),[{scopeId:'scope-a',recursive:true}],'Only this source\'s reachable folder is searched');
    assert(!ui.calls.some(c=>c.action==='enqueueJob'),'Rescanning never starts tagging');
    assert(ui.notices.some(message=>/checking its saved originals and adding new photographs as untagged/.test(message)));
    ui.state.sources[0].roots[0].missing=3;ui.state.sources[0].missing=3;ui.emit('photofindry:state',structuredClone(ui.state));await ui.window.PhotoFindryPanels.show('sources');
    assert(labels().includes('Review 3 missing…'));
  }finally{await ui.close();}
});

test('source image permission changes refresh Files in place and withdraw stale candidate pixels',async()=>{
  const ui=harness({}, {sourceDetails:{candidates:[{photoId:'p',filename:'one.jpg',candidates:[{id:'c'}]}]},'/api/source-candidate-preview':()=>new Blob(['safe'],{type:'image/jpeg'})});
  try{ui.emit('photofindry:state',structuredClone(ui.state));await ui.window.PhotoFindryPanels.show('sources');await ui.findButton('Preview candidate').click();assert(ui.all().some(n=>n.className==='pfp-candidate-preview'));ui.state.sources[0].mode='metadata';ui.state.sources[0].accessOriginals=false;ui.emit('photofindry:state',structuredClone(ui.state));await new Promise(resolve=>setImmediate(resolve));assert.equal(ui.all().find(n=>n.id==='advanced-panel').hidden,false);assert(!ui.all().some(n=>n.className==='pfp-candidate-preview'));assert(!ui.notices.some(s=>s.includes('Reopen the panel')));assert(!visiblePanelButtons(ui).includes('Preview candidate'));}finally{await ui.close();}
});

test('source navigation clears the previous job recovery context',async()=>{
 const ui=harness({sources:[{id:'a',label:'A',roots:[]},{id:'b',label:'B',roots:[]}]});
 try{await ui.window.PhotoFindryPanels.show('sources',{sourceId:'a',jobId:'job-a'});assert(ui.findButton('Recheck originals for the selected job'));ui.field('Source').value='b';await ui.field('Source').fire('change');await new Promise(r=>setImmediate(r));assert(!ui.all().some(n=>n.tagName==='BUTTON'&&n.textContent==='Recheck originals for the selected job'));await ui.window.PhotoFindryPanels.show('sources',{sourceId:'a',jobId:'job-a'});await ui.window.PhotoFindryPanels.show('sources');assert(!ui.all().some(n=>n.tagName==='BUTTON'&&n.textContent==='Recheck originals for the selected job'));assert(!ui.calls.some(c=>c.action==='recoverJobOriginals'));}finally{await ui.close();}
});

test('photograph-level human names retain the optional human age label without inventing a face reference',async()=>{
 const ui=harness({}, {'/api/photo':()=>({id:'p',name:'Saved photo',faces:[]})});
 try{await ui.window.PhotoFindryPanels.show('people',{photoId:'p'});const naming=ui.findButton('Add person label to this photograph…').click();await new Promise(r=>setImmediate(r));ui.field('New name').value='Alex';ui.field('Your age label (optional)').value='adult';await ui.findButton('Save person label').click();await naming;assert.deepEqual(ui.calls.find(c=>c.action==='assignPerson').params,{photoId:'p',name:'Alex',personId:null,ageBand:'adult'});assert.deepEqual(ui.errors,[]);}finally{await ui.close();}
});

test('completed export Finder controls use only server receipt identities and never displayed paths', async () => {
  const ui=harness({transferResults:[{kind:'library',id:'a'.repeat(64),label:'Saved library.photofindrybackup'},{kind:'source',id:'b'.repeat(64),label:'Saved source.photofindrysource.zip'}]});
  try {
    await ui.window.PhotoFindryPanels.show('portability');
    await ui.findButton('Show backup in Finder').click();await ui.findButton('Show archive in Finder').click();
    assert.deepEqual(ui.calls.filter(call=>call.action==='revealTransferResult'),[
      {action:'revealTransferResult',params:{kind:'library',id:'a'.repeat(64)}},
      {action:'revealTransferResult',params:{kind:'source',id:'b'.repeat(64)}},
    ]);
    ui.state.transferResults=[];ui.emit('photofindry:state',ui.state);
    assert(!ui.all().some(node=>node.tagName==='BUTTON'&&/Show (backup|archive) in Finder/.test(node.textContent)));
  } finally {await ui.close();}
});

test('an accepted or failed export cannot invent a Finder receipt from its progress label', async () => {
  const ui=harness({storageJob:{kind:'export',running:true,phase:'preparing',pathLabel:'Not finished.photofindrybackup'},sourceTransfer:{kind:'export',running:false,phase:'error',pathLabel:'Failed.zip'}});
  try {await ui.window.PhotoFindryPanels.show('portability');assert(!ui.all().some(node=>node.tagName==='BUTTON'&&/Show (backup|archive) in Finder/.test(node.textContent)));}
  finally {await ui.close();}
});

test('Files and Backups both import whole-library folders through the backup grant and inspect before replacement', async () => {
  for (const panel of ['sources', 'portability']) {
    const ui=harness({}, { inspectBackup: { photos: 93806, people: 5, bytes: 6400000000, includePreviews: true } });
    const kinds=[];ui.window.PhotoFindry.pick=async kind=>{kinds.push(kind);return{grantId:'backup-grant',label:'PhotoFindry.photofindrybackup'};};
    try {
      await ui.window.PhotoFindryPanels.show(panel);
      const labels=ui.all().map(node=>node.textContent).join('\n');
      assert.match(labels,/whole \.photofindrybackup folder/);assert.match(labels,/\.photofindrysource\.zip/);
      if(panel==='sources')assert(ui.all().some(node=>node.tagName==='H2'&&node.textContent==='Files'));
      const importing=ui.findButton('Import library backup…').click();await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(kinds,['backupOpen']);
      assert.deepEqual(ui.calls.filter(call=>call.action==='inspectBackup'),[{action:'inspectBackup',params:{sourceGrant:'backup-grant'}}]);
      assert(!ui.calls.some(call=>['restoreLibrary','attachSourceArchive','exportSourceArchive'].includes(call.action)));
      assert.equal(ui.findButton('Restore verified backup').disabled,true);
      assert.match(ui.all().find(node=>node.tagName==='DIALOG'&&node.open).textContent,/current library is backed up for recovery/);
      await ui.findButton('Cancel').click();await importing;
      assert(!ui.calls.some(call=>call.action==='restoreLibrary'));assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

const openDialog=ui=>ui.all().find(node=>node.tagName==='DIALOG'&&node.open);
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('source removal asks whether to archive; archiving exports and removes without a second review', async () => {
  const ui=harness({}, {prepareSourceArchive:{planId:'frozen-source-plan',photos:1,removedPhotos:0,people:1,faces:1,previews:1,bytes:100,includeImageCaches:true,missingImages:0}});
  const kinds=[];ui.window.PhotoFindry.pick=async kind=>{kinds.push(kind);return{grantId:'archive-destination-grant'};};
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const removing=ui.findButton('Remove source…').click();await settle();
    const dialog=openDialog(ui);
    assert.match(dialog.textContent,/Remove “Test source”\?/);assert.match(dialog.textContent,/never changed or deleted/);assert.match(dialog.textContent,/Without an archive, the removal is permanent/);
    assert(!ui.calls.some(call=>['prepareSourceArchive','prepareSourceRemoval','beginCleanupSession'].includes(call.action)),'choosing prepares nothing');
    await ui.findButton('Archive, then remove…').click();await removing;
    assert.deepEqual(ui.calls.filter(call=>call.action==='prepareSourceArchive'),[{action:'prepareSourceArchive',params:{sourceId:ui.state.sources[0].id,mode:'detach',includeImageCaches:true}}]);
    assert.deepEqual(kinds,['archiveSave']);
    assert.deepEqual(ui.calls.filter(call=>call.action==='exportSourceArchive'),[{action:'exportSourceArchive',params:{planId:'frozen-source-plan',destinationGrant:'archive-destination-grant',disconnect:true,confirmClearImages:true}}]);
    assert(!ui.calls.some(call=>['removeFolder','purgeSource','removeSource','prepareSourceRemoval','prepareCleanup','removeLibraryEntries','restoreLibrary','enqueueJob','startModel'].includes(call.action)));
    assert.equal(openDialog(ui),undefined);assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('removing without an archive shows exactly one irreversible warning and starts the removal job directly', async () => {
  const ui=harness({}, {prepareSourceRemoval:{id:'frozen-removal',count:3,photos:2,removedEntries:1,faces:4,label:'Test source',expiresAt:new Date(Date.now()+3600000).toISOString()},removeSource:{id:'removal-job',kind:'libraryCleanup',state:'queued'}});
  ui.window.PhotoFindry.pick=async()=>assert.fail('Removing without an archive never chooses a destination.');
  const dialogs=[];
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const removing=ui.findButton('Remove source…').click();await settle();
    dialogs.push(openDialog(ui).children[0].textContent);
    await ui.findButton('Remove without archive…').click();await settle();await settle();
    assert.deepEqual(ui.calls.filter(call=>call.action==='prepareSourceRemoval'),[{action:'prepareSourceRemoval',params:{sourceId:ui.state.sources[0].id}}]);
    assert(ui.calls.findIndex(call=>call.action==='beginCleanupSession')<ui.calls.findIndex(call=>call.action==='prepareSourceRemoval'),'processing pauses before the frozen review');
    const warning=openDialog(ui);dialogs.push(warning.children[0].textContent);
    assert.match(warning.textContent,/This cannot be undone/);assert.match(warning.textContent,/2 photographs and 1 entries in Removed/);assert.match(warning.textContent,/4 People faces/);
    assert.match(warning.textContent,/no archive and no Undo/);assert.match(warning.textContent,/Original photographs in the folder are not touched/);
    assert(!warning.children.some(node=>node.tagName==='LABEL'),'one warning, no extra acknowledgement step');
    assert(!ui.calls.some(call=>call.action==='removeSource'));
    await ui.findButton('Remove permanently').click();await removing;
    assert.deepEqual(ui.calls.filter(call=>call.action==='removeSource'),[{action:'removeSource',params:{removalId:'frozen-removal',confirmed:true}}]);
    assert.deepEqual(dialogs,['Remove “Test source”?','This cannot be undone']);
    assert(!ui.calls.some(call=>['prepareSourceArchive','exportSourceArchive','prepareCleanup','removeLibraryEntries','prepareRemovedDeletion','deleteRemovedEntries','removeFolder'].includes(call.action)),'no cleanup review or archive is required');
    assert.equal(openDialog(ui),undefined);assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('cancelling the irreversible warning removes nothing and releases processing', async () => {
  const ui=harness({}, {prepareSourceRemoval:{id:'frozen-removal',count:1,photos:1,removedEntries:0,faces:0,label:'Test source'}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const removing=ui.findButton('Remove source…').click();await settle();
    await ui.findButton('Remove without archive…').click();await settle();await settle();
    await ui.findButton('Cancel').click();await removing;
    assert(!ui.calls.some(call=>call.action==='removeSource'));
    assert(ui.calls.some(call=>call.action==='endCleanupSession'),'the processing hold ends');
    assert.equal(ui.state.sources.length,1);assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('cancelled source removal leaves the gallery intact and does not choose or write an archive', async () => {
  const ui=harness({}, {prepareSourceArchive:{planId:'review-only',photos:1}});
  ui.window.PhotoFindry.pick=async()=>assert.fail('Cancelling the review must not open a destination chooser.');
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const removing=ui.findButton('Remove source…').click();await settle();
    await ui.findButton('Cancel').click();await removing;
    assert(!ui.calls.some(call=>['prepareSourceArchive','exportSourceArchive','prepareSourceRemoval','removeSource','beginCleanupSession'].includes(call.action)));assert.equal(ui.state.sources.length,1);
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('source removal chooses only active sources and never silently removes the other gallery sources', async () => {
  const ui=harness({sources:[{id:'a',label:'Archive already removed',mode:'archived'},{id:'b',label:'Current source',photoCount:2},{id:'c',label:'Other source',photoCount:3},{id:'d',label:'Already removing',photoCount:4,removing:true}]},{prepareSourceArchive:{planId:'chosen-c',photos:3}});
  ui.window.PhotoFindry.pick=async()=>({cancelled:true});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const removing=ui.findButton('Remove source…').click();await settle();
    const chooser=ui.field('Source to remove');assert.equal(chooser.value,'b');assert.deepEqual(chooser.children.map(node=>node.value),['b','c']);
    assert(!ui.calls.some(call=>call.action==='prepareSourceArchive'));
    chooser.value='c';await ui.findButton('Continue').click();await settle();
    assert.match(openDialog(ui).textContent,/Remove “Other source”\?/);
    await ui.findButton('Archive, then remove…').click();await removing;
    assert.deepEqual(ui.calls.filter(call=>call.action==='prepareSourceArchive'),[{action:'prepareSourceArchive',params:{sourceId:'c',mode:'detach',includeImageCaches:true}}]);
    assert(!ui.calls.some(call=>call.action==='exportSourceArchive'),'a cancelled destination writes nothing');assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('a library replacement discards an old source removal preparation and destination grant', async () => {
  for(const phase of ['preparation','destination','direct']) {
    let release;const waiting=new Promise(resolve=>{release=resolve;});
    const plan={planId:'old-plan',photos:1};
    const ui=harness({}, {prepareSourceArchive:phase==='preparation'?()=>waiting:plan,prepareSourceRemoval:phase==='direct'?()=>waiting:{id:'x'}});
    ui.window.PhotoFindry.pick=async()=>waiting;
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      const removing=ui.findButton('Remove source…').click();await settle();
      void ui.findButton(phase==='direct'?'Remove without archive…':'Archive, then remove…').click();await settle();await settle();
      ui.emit('photofindry:library-restored');release(phase==='destination'?{grantId:'old-destination'}:phase==='direct'?{id:'old-removal',photos:1}:plan);await removing;
      assert(!ui.all().some(node=>node.tagName==='DIALOG'&&node.open));assert(!ui.calls.some(call=>['exportSourceArchive','removeSource'].includes(call.action)));
      assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

test('a source being removed shows its job and offers no further source actions', async () => {
  const ui=harness({sources:[{id:'gone',label:'Work',photoCount:60978,status:'available',removing:true,roots:[]}],jobs:{jobs:[{id:'removal-job',kind:'libraryCleanup',sourceId:'gone',state:'running',title:'Remove source “Work”'}]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const text=ui.all().find(node=>node.className==='pfp-body').textContent;
    assert.match(text,/being removed permanently/);assert.match(text,/Remove source “Work”/);
    for(const label of ['Remove source…','Choose originals folder…','Export source archive…','Archive & disconnect…']) assert(!ui.all().some(node=>node.tagName==='BUTTON'&&node.textContent===label),label);
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('archived source export reports the native attach-first requirement instead of silently doing nothing', async () => {
  const ui=harness({sources:[{id:'old-source',label:'Already archived',mode:'archived'}]});
  try {
    await ui.window.PhotoFindryPanels.show('portability');
    ui.field('Source to export').value='old-source';await ui.findButton('Export source…').click();
    assert.match(ui.errors.at(-1),/Attach this source archive before exporting it again/);
    assert(!ui.calls.some(call=>['prepareSourceArchive','exportSourceArchive'].includes(call.action)));
  } finally {await ui.close();}
});

test('a failed replacement folder check restores the primary chooser instead of leaving a dead review', async () => {
  const source={id:'source-a',label:'Imported folder',mode:'metadata',accessOriginals:false,roots:[{id:'root-a',locationLabel:'/Users/old/pCloud Drive/Photos'}]};
  const ui=harness({sources:[source]},{prepareSourceConnection:{planId:'old-plan',sourceId:source.id,rootId:'root-a',count:2},locateSource:()=>{throw Error('The selected folder is unavailable.');}});
  ui.window.PhotoFindry.pick=async()=>({grantId:'new-folder',locationLabel:'/Users/current/pCloud Drive/Photos'});
  try {
    await ui.window.PhotoFindryPanels.show('sources');await ui.findButton('Review originals').click();
    await ui.findButton('Choose another folder…').click();
    assert.match(ui.errors.at(-1),/selected folder is unavailable/);
    assert(visiblePanelButtons(ui).includes('Choose originals folder…'));
    assert(!ui.calls.some(call=>call.action==='confirmSourceConnection'));
  } finally {await ui.close();}
});

test('a delayed This library removal entry cannot open a review after navigation supersedes it', async () => {
  let release;const waiting=new Promise(resolve=>{release=resolve;});
  const ui=harness({}, {sourceDetails:()=>waiting});
  try {
    const opening=ui.window.PhotoFindryPanels.removeSource();await new Promise(resolve=>setImmediate(resolve));
    await ui.window.PhotoFindryPanels.show('people');release({candidates:[],totalCount:0});await opening;
    assert(!ui.calls.some(call=>call.action==='prepareSourceArchive'));assert(!ui.all().some(node=>node.tagName==='DIALOG'&&node.open));assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('backup and source import discard native chooser or inspection results after navigation and library replacement', async () => {
  const flows=[{button:'Import library backup…',kind:'backupOpen',inspection:'inspectBackup',command:'restoreLibrary'},
    {button:'Attach source archive…',kind:'archiveOpen',inspection:'inspectSourceArchive',command:'attachSourceArchive'}];
  for(const flow of flows)for(const phase of ['chooser','inspection'])for(const interruption of ['navigation','replacement']) {
    let release;const waiting=new Promise(resolve=>{release=resolve;});
    const details={photos:2,people:1,faces:2,bytes:100};
    const ui=harness({}, {[flow.inspection]:phase==='inspection'?()=>waiting:details});
    const kinds=[];ui.window.PhotoFindry.pick=async kind=>{kinds.push(kind);return phase==='chooser'?waiting:{grantId:'old-library-grant'};};
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      const importing=ui.findButton(flow.button).click();await new Promise(resolve=>setImmediate(resolve));
      if(interruption==='navigation')await ui.window.PhotoFindryPanels.show('people');
      else ui.emit('photofindry:library-restored');
      release(phase==='chooser'?{grantId:'old-library-grant'}:details);await importing;
      assert.deepEqual(kinds,[flow.kind]);
      assert.equal(ui.calls.filter(call=>call.action===flow.inspection).length,phase==='chooser'?0:1);
      assert(!ui.calls.some(call=>call.action===flow.command));assert(!ui.all().some(node=>node.tagName==='DIALOG'&&node.open));
      assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

test('an old accepted import confirmation cannot restore or attach after another panel supersedes it', async () => {
  for(const flow of [{button:'Import library backup…',inspection:'inspectBackup',approval:'Restore verified backup',command:'restoreLibrary'},
    {button:'Attach source archive…',inspection:'inspectSourceArchive',approval:'Attach verified source',command:'attachSourceArchive'}]) {
    const ui=harness({}, {[flow.inspection]:{photos:2,people:1,faces:2,bytes:100}});
    ui.window.PhotoFindry.pick=async()=>({grantId:'old-library-grant'});
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      const importing=ui.findButton(flow.button).click();await new Promise(resolve=>setImmediate(resolve));
      const dialog=ui.all().find(node=>node.tagName==='DIALOG'&&node.open);
      const acknowledgement=dialog.children.find(node=>node.tagName==='LABEL'&&node.textContent.includes('I want'));
      if(acknowledgement){acknowledgement.children[0].checked=true;await acknowledgement.children[0].fire('change');}
      await ui.window.PhotoFindryPanels.show('people');await ui.findButton(flow.approval).click();await importing;
      assert(!ui.calls.some(call=>call.action===flow.command));assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

test('current inspected imports still commit only the approved native grant', async () => {
  for(const flow of [{button:'Import library backup…',inspection:'inspectBackup',approval:'Restore verified backup',command:'restoreLibrary',params:{sourceGrant:'chosen-native-grant',confirmReplace:true}},
    {button:'Attach source archive…',inspection:'inspectSourceArchive',approval:'Attach verified source',command:'attachSourceArchive',params:{sourceGrant:'chosen-native-grant',confirm:true}}]) {
    const ui=harness({}, {[flow.inspection]:{photos:2,people:1,faces:2,bytes:100}});
    ui.window.PhotoFindry.pick=async()=>({grantId:'chosen-native-grant'});
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      const importing=ui.findButton(flow.button).click();await new Promise(resolve=>setImmediate(resolve));
      const dialog=ui.all().find(node=>node.tagName==='DIALOG'&&node.open);
      const acknowledgement=dialog.children.find(node=>node.tagName==='LABEL'&&node.textContent.includes('I want'));
      if(acknowledgement){acknowledgement.children[0].checked=true;await acknowledgement.children[0].fire('change');}
      await ui.findButton(flow.approval).click();await importing;
      assert.deepEqual(ui.calls.filter(call=>call.action===flow.command),[{action:flow.command,params:flow.params}]);assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

function visiblePanelButtons(ui) {
  return ui.all().filter(node => node.tagName === 'BUTTON' && !node.hidden && (() => {
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      if (parent.hidden || parent.tagName === 'DETAILS' && !parent.open || parent.tagName === 'DIALOG' && !parent.open) return false;
    }
    return true;
  })()).map(node => node.textContent);
}

function importedSource(roots = [{ id: 'root-a', label: 'Automatic Upload', locationLabel: '/Users/other-mac/pCloud Drive/Automatic Upload' }]) {
  return { id: 'imported-source', label: 'Automatic Upload', mode: 'metadata', accessOriginals: false, status: 'offline',
    photoCount: 32827, available: 0, needsReview: 26959, roots };
}

function automaticSource(overrides = {}) {
  return { ...importedSource(), automaticLifecycleVersion: 1, originalsFolderSelected: true,
    mode: 'connected', accessOriginals: true, status: 'available', available: 32827, needsReview: 0,
    roots: [{ id: 'root-a', selected: true, locationLabel: '/Volumes/Photo drive/Automatic Upload' }], ...overrides };
}

test('a new automatic source needs one native folder choice and never a routine second confirmation', async () => {
  const source=automaticSource({mode:'metadata',accessOriginals:false,originalsFolderSelected:false,available:0,status:'offline',needsReview:26959,
    roots:[{id:'root-a',selected:false,locationLabel:'/Users/other/Automatic Upload'}]});
  const check={id:'root-a',sourceId:source.id,rootId:'root-a',kind:'sourceSelection',state:'running',automaticLifecycleVersion:1};
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}}, {locateSource:{submittedJob:check}});
  ui.window.PhotoFindry.pick=async()=>({grantId:'one-folder-grant',locationLabel:'/Volumes/Photos/Automatic Upload'});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    assert.match(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Choose this Mac’s originals folder once/);
    assert.match(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Identity checkAfter folder selection/);
    assert.doesNotMatch(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Identity conflicts26,959/);
    await ui.findButton('Choose originals folder…').click();
    assert.match(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Checking originals automatically/);
    source.mode='connected';source.accessOriginals=true;source.originalsFolderSelected=true;
    source.roots[0].selected=true;source.status='available';source.available=source.photoCount;source.needsReview=0;
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,240));
    assert.match(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Originals folder connected/);
    assert.equal(ui.calls.filter(call=>call.action==='locateSource').length,1);
    assert(!ui.calls.some(call=>['prepareSourceConnection','confirmSourceConnection','enqueueJob','startModel','jobAction'].includes(call.action)));
    assert.deepEqual(ui.state.jobs,{paused:true,jobs:[]},'folder selection is not a processing job or queue resume');
    assert(!visiblePanelButtons(ui).some(label=>/Confirm|Review checked|Choose originals/.test(label)));
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('opened source sections stay open when background checks refresh the Files panel', async () => {
  const source=automaticSource({needsReview:58});
  const ui=harness({sources:[source],jobs:{jobs:[]}});
  const section=label=>ui.all().find(n=>n.tagName==='DETAILS'&&n.children[0]?.textContent===label);
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    const options=section('Source options');assert.equal(options.open,false);
    options.open=true;await options.fire('toggle');
    for (const available of [31876,31877,31878]) {
      source.available=available;ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
      await new Promise(resolve=>setTimeout(resolve,240));
    }
    assert.notEqual(section('Source options'),options,'the background update rebuilt the panel');
    assert.equal(section('Source options').open,true);
    assert.equal(section('Add or import photos').open,false);
    section('Source options').open=false;await section('Source options').fire('toggle');
    source.available=31879;ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,240));
    assert.equal(section('Source options').open,false);
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('automatic multi-root selection uses the exact unselected root and ignores processing Jobs', async () => {
  const source=automaticSource({originalsFolderSelected:false,roots:[{id:'root-a',selected:true,locationLabel:'/Volumes/A'},
    {id:'root-b',selected:false,locationLabel:'/Users/other/B'}]});
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}}, {locateSource:{submittedJob:{id:'root-b',rootId:'root-b',sourceId:source.id,kind:'sourceSelection',state:'running'}}});
  ui.window.PhotoFindry.pick=async()=>({grantId:'root-b-grant',locationLabel:'/Volumes/B'});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert.equal(ui.findButton('Choose originals folder…').disabled,true);
    ui.field('Saved originals folder').value='root-b';await ui.field('Saved originals folder').fire('change');
    await ui.findButton('Choose originals folder…').click();
    assert.deepEqual(ui.calls.filter(call=>call.action==='locateSource'),[{action:'locateSource',params:{sourceId:source.id,rootId:'root-b',folderGrant:'root-b-grant'}}]);
    source.roots[1].selected=true;source.roots[1].selectionPending=true;source.originalsFolderSelected=true;source.status='checking';
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
    assert.match(ui.all().find(n=>n.className.includes('pfp-automatic-source')).textContent,/Checking originals automatically/);
    assert(!visiblePanelButtons(ui).some(label=>/Confirm|Review checked|Choose originals/.test(label)));
    assert(!ui.calls.some(call=>['jobAction','enqueueJob','prepareSourceConnection','confirmSourceConnection'].includes(call.action)));
    assert.equal(source.roots[0].selected,true);assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('later backend selection failure overrides the provisional selection receipt without retrying work', async () => {
  const source=automaticSource({mode:'metadata',accessOriginals:false,originalsFolderSelected:false,status:'offline',available:0,
    roots:[{id:'root-a',selected:false,status:'offline',locationLabel:'/Users/other/A'}]});
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}}, {locateSource:{submittedJob:{id:'root-a',rootId:'root-a',kind:'sourceSelection',state:'running'}}});
  ui.window.PhotoFindry.pick=async()=>({grantId:'one-folder-grant',locationLabel:'/Volumes/A'});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await ui.findButton('Choose originals folder…').click();
    assert.match(ui.all().find(node=>node.className.includes('pfp-automatic-source')).textContent,/Checking originals automatically/);
    source.folderSelectionPending=true;source.roots[0].selectionPending=true;source.roots[0].status='checking';
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
    source.folderSelectionPending=false;source.roots[0].selectionPending=false;source.roots[0].status='offline';
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
    assert.match(ui.all().find(node=>node.className.includes('pfp-automatic-source')).textContent,/Choose this Mac’s originals folder once/);
    assert(visiblePanelButtons(ui).includes('Choose originals folder…'));
    assert.equal(ui.calls.filter(call=>call.action==='locateSource').length,1);
    assert(!ui.calls.some(call=>['prepareSourceConnection','confirmSourceConnection','jobAction','enqueueJob'].includes(call.action)));
    assert.equal(ui.state.jobs.paused,true);assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('selection already cleared by the post-action snapshot cannot be held by its accepted receipt', async () => {
  const source=automaticSource({mode:'metadata',accessOriginals:false,originalsFolderSelected:false,status:'offline',available:0,
    roots:[{id:'root-a',selected:false,status:'offline',locationLabel:'/Users/other/A'}]});
  const accepted=structuredClone(source);accepted.folderSelectionPending=true;accepted.roots[0].selectionPending=true;
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}}, {locateSource:{sources:[accepted],submittedJob:{id:'root-a',rootId:'root-a',kind:'sourceSelection',state:'running'}}});
  ui.window.PhotoFindry.pick=async()=>({grantId:'one-folder-grant',locationLabel:'/Volumes/A'});
  try {
    await ui.window.PhotoFindryPanels.show('sources');await ui.findButton('Choose originals folder…').click();
    assert.match(ui.all().find(node=>node.className.includes('pfp-automatic-source')).textContent,/Choose this Mac’s originals folder once/);
    assert(visiblePanelButtons(ui).includes('Choose originals folder…'));
    assert.equal(ui.calls.filter(call=>call.action==='locateSource').length,1);
    assert(!ui.calls.some(call=>['prepareSourceConnection','confirmSourceConnection','jobAction','enqueueJob'].includes(call.action)));
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('selected automatic folders update offline and checking state without reconnect prompts or losing drafts', async () => {
  const source=automaticSource();const ui=harness({sources:[source],jobs:{paused:true,jobs:[{
    id:'explicit-check-paused',kind:'sourceRecovery',sourceId:source.id,sourceRootId:'root-a',sourceAction:'check',state:'paused',
  }]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    const name=ui.field('Source name');name.value='Keep this draft';await name.fire('input');name.focus();
    for (const [status,expected] of [['offline',/Waiting for the folder to return/],['unchecked',/Checking originals automatically/],['available',/Originals folder connected/]]) {
      source.status=status;source.available=status==='available'?source.photoCount:0;
      ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
      const connection=ui.all().find(n=>n.className.includes('pfp-automatic-source'));
      assert.match(connection.textContent,expected);assert.equal(ui.field('Source name'),name);assert.equal(name.value,'Keep this draft');
      assert.equal(ui.document.activeElement,name);assert(!visiblePanelButtons(ui).some(label=>/Choose originals|Review|Confirm/.test(label)));
    }
    assert(!ui.calls.some(call=>['locateSource','prepareSourceConnection','confirmSourceConnection','checkSources','enqueueJob','cleanupPurge'].includes(call.action)));
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('automatic Files uses the selected root status and counts instead of another available root', async () => {
  const source=automaticSource({photoCount:20,available:10,missing:8,unchecked:2,needsReview:0,
    roots:[{id:'root-a',selected:true,status:'available',photoCount:10,available:10,missing:0,unchecked:0,needsReview:0,locationLabel:'/Volumes/A'},
      {id:'root-b',selected:true,status:'permission',photoCount:10,available:0,missing:0,unchecked:10,needsReview:0,locationLabel:'/Volumes/B'}]});
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const choose=ui.field('Folder to change or review');choose.value='root-b';await choose.fire('change');
    let connection=ui.all().find(node=>node.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent,/Folder access needed/);
    assert.match(connection.textContent,/Photographs10Available0Missing at checked locations0/);
    assert(visiblePanelButtons(ui).includes('Allow folder access…'));
    ui.field('Folder to change or review').value='root-a';await ui.field('Folder to change or review').fire('change');
    connection=ui.all().find(node=>node.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent,/Originals folder connected/);
    assert.match(connection.textContent,/Photographs10Available10Missing at checked locations0/);
    assert(!visiblePanelButtons(ui).includes('Allow folder access…'));
    assert(!ui.calls.some(call=>['locateSource','prepareSourceConnection','confirmSourceConnection','jobAction','enqueueJob'].includes(call.action)),
      'choosing a presentation root does not change grants or resume work');
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('automatic first connection retains the active source-name control while withdrawing old pixels', async () => {
  const source=automaticSource({mode:'metadata',accessOriginals:false,status:'checking',originalsFolderSelected:false,folderSelectionPending:true,
    roots:[{id:'root-a',selected:false,status:'checking',selectionPending:true,locationLabel:'/Volumes/A'}]});
  const ui=harness({sources:[source]});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    const name=ui.field('Source name');name.value='Still typing';await name.fire('input');name.focus();
    source.mode='connected';source.accessOriginals=true;source.originalsFolderSelected=true;source.folderSelectionPending=false;source.status='available';
    source.roots[0].selected=true;source.roots[0].selectionPending=false;source.roots[0].status='available';
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setImmediate(resolve));
    assert.equal(ui.field('Source name'),name);assert.equal(name.value,'Still typing');assert.equal(ui.document.activeElement,name);
    assert.match(ui.all().find(node=>node.className.includes('pfp-automatic-source')).textContent,/Originals folder connected/);
    assert(!ui.calls.some(call=>['confirmSourceConnection','locateSource','jobAction','enqueueJob'].includes(call.action)));
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('automatic initial reconciliation shows bounded progress and only freshly checked identity conflicts', async () => {
  const source=automaticSource({status:'checking',photoCount:90000,available:32,needsReview:0,unchecked:89968,folderSelectionPending:true,
    roots:[{id:'root-a',selected:true,status:'checking',selectionPending:true,photoCount:90000,available:32,unchecked:89968,missing:0,needsReview:0,
      observationChecked:32,observationTotal:90000,locationLabel:'/Volumes/A'}]});
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    let connection=ui.all().find(node=>node.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent,/Checking originals automatically/);
    assert.match(connection.textContent,/Locations checked32 of 90,000/);
    assert.match(connection.textContent,/Still to check89,968/);
    assert.match(connection.textContent,/Unchecked originals are not counted as missing/);
    assert.match(connection.textContent,/Identity checkIn progress/);
    assert(!visiblePanelButtons(ui).includes('Review identity conflicts'));
    source.needsReview=1;source.roots[0].needsReview=1;source.roots[0].observationChecked=33;
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
    connection=ui.all().find(node=>node.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent,/Locations checked33 of 90,000/);
    assert.match(connection.textContent,/Identity conflicts1/);
    assert(visiblePanelButtons(ui).includes('Review identity conflicts'),'fresh checked conflicts remain actionable during the remaining system scan');
    assert(!ui.calls.some(call=>['locateSource','prepareSourceConnection','confirmSourceConnection','jobAction','enqueueJob'].includes(call.action)),
      'rendering system progress never confirms identities or resumes processing');
    assert.deepEqual(ui.errors,[]);
  } finally {await ui.close();}
});

test('automatic source observations preserve the matching-originals review across refresh and drafts', async () => {
  const source = automaticSource({ needsReview: 1 });
  const plan = { planId: 'retained-plan', sourceId: source.id, rootId: 'root-a', count: 19, unresolved: 1 };
  const ui = harness({ sources: [source] }, { prepareSourceConnection: plan });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    ui.emit('photofindry:state', structuredClone(ui.state));
    await ui.findButton('Review identity conflicts').click();
    assert(visiblePanelButtons(ui).includes('Confirm matching locations'));
    source.available += 1;
    ui.emit('photofindry:state', structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 250));
    assert(visiblePanelButtons(ui).includes('Confirm matching locations'), 'completed review survives automatic refresh');
    const name = ui.field('Source name'); name.value = 'Unfinished name'; await name.fire('input'); name.focus();
    source.available += 1;
    ui.emit('photofindry:state', structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 250));
    assert(visiblePanelButtons(ui).includes('Confirm matching locations'), 'partial availability repaint retains the review');
    assert.equal(ui.field('Source name'), name);
    assert.equal(ui.calls.filter(call => call.action === 'prepareSourceConnection').length, 1);
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection'));
    await ui.findButton('Cancel review').click();
    assert(!visiblePanelButtons(ui).includes('Confirm matching locations'));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('native access renewal stays automatic and preserves source-name edits', async () => {
  const source=automaticSource();source.roots[0].nativeAccessStatus='restoring';
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    const name=ui.field('Source name');name.value='Unfinished name';await name.fire('input');name.focus();
    for(const [status,copy] of [['restoring',/Restoring folder access/],['unavailable',/retry automatically/]]){
      source.roots[0].nativeAccessStatus=status;ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));await new Promise(resolve=>setTimeout(resolve,230));
      assert.match(ui.all().find(node=>node.className.includes('pfp-native-access-status')).textContent,copy);
      assert(!visiblePanelButtons(ui).some(label=>/Allow folder|Choose originals|Review identity/.test(label)));
      assert.equal(ui.field('Source name'),name);assert.equal(name.value,'Unfinished name');assert.equal(ui.document.activeElement,name);
    }
    assert(!ui.calls.some(call=>['locateSource','jobAction','enqueueJob','confirmSourceConnection'].includes(call.action)));
  } finally {await ui.close();}
});

test('only typed native permission failures offer the exact root folder chooser', async () => {
  for(const status of ['permissionDenied','invalidGrant']){
    const source=automaticSource();source.roots[0].nativeAccessStatus=status;
    const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}}, {locateSource:{submittedJob:{id:'root-a',rootId:'root-a',kind:'sourceSelection',state:'running'}}});
    ui.window.PhotoFindry.pick=async()=>({grantId:'native-owner-typed-grant',locationLabel:'/Volumes/Originals'});
    try {
      await ui.window.PhotoFindryPanels.show('sources');await ui.findButton('Allow folder access…').click();
      assert.deepEqual(ui.calls.filter(call=>call.action==='locateSource'),[{action:'locateSource',params:{sourceId:source.id,rootId:'root-a',folderGrant:'native-owner-typed-grant'}}]);
      assert(!ui.calls.some(call=>['jobAction','enqueueJob','prepareSourceConnection','confirmSourceConnection'].includes(call.action)));
      assert.equal(ui.state.jobs.paused,true);assert.deepEqual(ui.errors,[]);
    } finally {await ui.close();}
  }
});

test('a missing access owner points to verified recovery separately from original identity conflicts', async () => {
  const source=automaticSource({status:'needsReview',needsReview:1});source.roots[0].nativeAccessStatus='ownerUnavailable';
  const ui=harness({sources:[source],jobs:{paused:true,jobs:[]}});
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const copy=ui.all().find(node=>node.className.includes('pfp-native-access-status')).textContent;
    assert.match(copy,/verified companion recovery/);assert.match(copy,/choosing the folder again cannot repair/);
    const recovery=ui.all().find(node=>node.tagName==='A'&&node.textContent==='Recover companion');assert.equal(recovery.href,'photofindry-companion://open');
    const setup=ui.all().find(node=>node.tagName==='A'&&node.textContent==='Verified setup help');assert.equal(setup.href,'https://photofindry.com/#install');
    assert(!visiblePanelButtons(ui).some(label=>/Allow folder|Choose originals/.test(label)));
    assert(visiblePanelButtons(ui).includes('Review identity conflicts'),'access repair never erases a real identity conflict');
    assert(!ui.calls.some(call=>['locateSource','jobAction','enqueueJob'].includes(call.action)));
  } finally {await ui.close();}
});

test('a partially connected saved folder offers identity review without repeating folder selection', async () => {
  const source = automaticSource({ status: 'available', originalsFolderSelected: false, needsReview: 4,
    roots: [{ id: 'root-a', selected: false, status: 'available', needsReview: 4, locationLabel: '/saved/Work' }] });
  const ui = harness({ sources: [source] }, { prepareSourceConnection: {
    sourceId: source.id, planId: 'review-plan', count: 4, unresolved: 1, rootLocationLabel: '/saved/Work', examples: [],
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources', { sourceId: source.id, rootId: 'root-a', jobId: 'blocked-tagging' });
    const connection = ui.all().find(node => node.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent, /Some original identities need review/);
    assert(connection.children.some(node => node.textContent.includes('Review identity conflicts')));
    await ui.findButton('Review identity conflicts').click();
    assert.equal(ui.findButton('Confirm matching locations').disabled, false);
    assert.deepEqual(ui.calls.find(call => call.action === 'prepareSourceConnection').params, { sourceId: source.id, rootId: 'root-a' });
    assert(!ui.calls.some(call => ['locateSource', 'confirmSourceConnection', 'jobAction'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('automatic source exceptions remain explicit and an offline drive is never presented as deleted', async () => {
  for (const [overrides,label] of [[{status:'needsReview',needsReview:2},'Review identity conflicts'],[{status:'permission',accessOriginals:false},'Allow folder access…']]) {
    const source=automaticSource(overrides);const ui=harness({sources:[source]});
    try {
      await ui.window.PhotoFindryPanels.show('sources');assert(visiblePanelButtons(ui).includes(label));
      assert(!ui.calls.some(call=>['confirmSourceConnection','confirmSourceMatch','locateSource','enqueueJob'].includes(call.action)));
    } finally {await ui.close();}
  }
  const ui=harness({sources:[automaticSource({status:'offline',available:0,missing:12})]});
  try {
    await ui.window.PhotoFindryPanels.show('sources');const connection=ui.all().find(n=>n.className.includes('pfp-automatic-source'));
    assert.match(connection.textContent,/folder is disconnected.*stays selected.*checked automatically/);
    assert.doesNotMatch(connection.textContent,/permanently removed|deleted originals/);
    assert(!visiblePanelButtons(ui).some(label=>/Choose originals|Confirm|Remove/.test(label)));
    assert(!ui.calls.some(call=>/remove|purge|confirm/i.test(call.action)));
  } finally {await ui.close();}
});

test('imported Files prioritizes choosing this Mac’s original folder, shows the old path, and collapses secondary work', async () => {
  const ui = harness({ sources: [importedSource()] });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /\/Users\/other-mac\/pCloud Drive\/Automatic Upload/);
    const visible = visiblePanelButtons(ui);
    assert(visible.includes('Choose originals folder…'));
    for (const label of ['Save name', 'Review originals', 'Import library backup…', 'Attach source archive…', 'Remove source…', 'Read QR image…', 'Scan with camera…']) assert(!visible.includes(label), label);
    assert(ui.all().filter(node => node.tagName === 'DETAILS').every(node => !node.open));
    assert(!ui.calls.some(call => ['prepareSourceConnection', 'locateSource', 'checkSources', 'enqueueJob', 'ensurePreview'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('job recovery selects the supplied source root and rejects an unknown root without confirming anything', async () => {
  const source = importedSource([{ id: 'root-a', locationLabel: '/Photos/A' }, { id: 'root-b', locationLabel: '/Photos/B' }]);
  const ui = harness({ sources: [source] });
  try {
    await ui.window.PhotoFindryPanels.show('sources', { sourceId: source.id, rootId: 'root-b', jobId: 'waiting' });
    assert.equal(ui.field('Saved originals folder').value, 'root-b');
    assert.equal(ui.findButton('Choose originals folder…').disabled, false);
    await ui.window.PhotoFindryPanels.show('sources', { sourceId: source.id, rootId: 'unknown', jobId: 'waiting' });
    assert.equal(ui.field('Saved originals folder').value, '');
    assert.equal(ui.findButton('Choose originals folder…').disabled, true);
    assert(!ui.calls.some(call => ['confirmSourceConnection', 'locateSource', 'enqueueJob'].includes(call.action)));
  } finally { await ui.close(); }
});

test('reconnecting multiple saved roots requires explicit root selection and uses only the matching source and native grant', async () => {
  const ui = harness({ sources: [importedSource([
    { id: 'root-a', locationLabel: '/Users/other/Photos/A' }, { id: 'root-b', locationLabel: '/Users/other/Photos/B' },
  ])] }, { locateSource: { submittedJob: { id: 'check-b', sourceId: 'imported-source', sourceRootId: 'root-b', kind: 'sourceRecovery', state: 'queued' } } });
  const kinds = []; ui.window.PhotoFindry.pick = async kind => { kinds.push(kind); return { grantId: 'chosen-folder', locationLabel: '/Users/this/Photos/B' }; };
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert.equal(ui.field('Saved originals folder').value, '');
    assert.equal(ui.findButton('Choose originals folder…').disabled, true);
    await ui.findButton('Choose originals folder…').click(); assert.deepEqual(kinds, []);
    ui.field('Saved originals folder').value = 'root-b'; await ui.field('Saved originals folder').fire('change'); await new Promise(resolve => setImmediate(resolve));
    await ui.findButton('Choose originals folder…').click();
    assert.deepEqual(kinds, ['sourceFolder']);
    assert.deepEqual(ui.calls.filter(call => call.action === 'locateSource'), [{ action: 'locateSource', params: { sourceId: 'imported-source', rootId: 'root-b', folderGrant: 'chosen-folder' } }]);
    assert(!ui.calls.some(call => ['addFolders', 'confirmSourceConnection', 'startModel', 'enqueueJob'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a chosen folder waits for its own completed check, then reviews old and new paths before acknowledged confirmation', async () => {
  const source = importedSource();
  const check = { id: 'my-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', state: 'queued' };
  const plan = { planId: 'review-plan', sourceId: source.id, rootId: 'root-a', previousRootLocationLabel: source.roots[0].locationLabel,
    rootLocationLabel: '/Users/this-mac/pCloud Drive/Automatic Upload', count: 12, unresolved: 26947, examples: [{ relativePath: '2020/photo.jpg' }] };
  const ui = harness({ sources: [source], jobs: { jobs: [] } }, {
    locateSource: () => { ui.state.jobs.jobs.push(check); return { submittedJob: check }; }, prepareSourceConnection: plan,
    confirmSourceConnection: { submittedJob: { id: 'confirm-exact', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'queued' } },
  });
  ui.window.PhotoFindry.pick = async kind => ({ grantId: 'originals-grant', locationLabel: plan.rootLocationLabel });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await ui.findButton('Choose originals folder…').click();
    assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
    assert.equal(ui.findButton('Choose originals folder…').disabled, true);
    ui.state.jobs.jobs.push({ id: 'other-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', state: 'running' });
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state)); ui.state.jobs.jobs[1].state = 'completed'; ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 240)); assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
    check.state = 'completed'; ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 240));
    assert.deepEqual(ui.calls.filter(call => call.action === 'prepareSourceConnection'), [{ action: 'prepareSourceConnection', params: { sourceId: source.id, rootId: 'root-a' } }]);
    const review = ui.all().find(node => node.className.split(' ').includes('pfp-originals-review'));
    assert.match(review.textContent, /\/Users\/other-mac\/pCloud Drive\/Automatic Upload/); assert.match(review.textContent, /\/Users\/this-mac\/pCloud Drive\/Automatic Upload/);
    assert.match(review.textContent, /Other locations in this source still unresolved/);
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection'));
    const confirming = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
    const approval = ui.findButton('Confirm 12 locations'); assert.equal(approval.disabled, true);
    const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change'); await approval.click(); await confirming;
    assert.deepEqual(ui.calls.filter(call => call.action === 'confirmSourceConnection'), [{ action: 'confirmSourceConnection', params: { sourceId: source.id, planId: 'review-plan', confirmed: true } }]);
    assert(!ui.calls.some(call => ['addFolders', 'startModel', 'enqueueJob'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a zero-match folder offers choose folder and a disabled confirmation without a misleading failure', async () => {
  const ui = harness({ sources: [importedSource()] }, { prepareSourceConnection: { planId: 'no-matches', sourceId: 'imported-source', rootId: 'root-a', count: 0, unresolved: 26959,
    previousRootLocationLabel: '/Users/old/pCloud Drive/Automatic Upload', rootLocationLabel: '/Users/current/Wrong folder' } });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    assert.equal(ui.findButton('Confirm matching locations').disabled, true);
    const buttons = visiblePanelButtons(ui); assert.equal(buttons.filter(label => label === 'Choose originals folder…').length, 1);
    assert.match(ui.all().find(node => node.className.split(' ').includes('pfp-originals-review')).textContent, /No matching originals in this folder/);
    await ui.findButton('Confirm matching locations').click(); assert(!ui.calls.some(call => call.action === 'confirmSourceConnection'));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('folder chooser and match review results cannot mutate a superseded source or library', async () => {
  for (const interruption of ['source', 'library', 'navigation']) {
    let release; const chosen = new Promise(resolve => { release = resolve; });
    const ui = harness({ sources: [importedSource(), { id: 'other-source', label: 'Other', roots: [] }] });
    ui.window.PhotoFindry.pick = async () => chosen;
    try {
      await ui.window.PhotoFindryPanels.show('sources'); const locating = ui.findButton('Choose originals folder…').click(); await new Promise(resolve => setImmediate(resolve));
      if (interruption === 'source') { ui.field('Source').value = 'other-source'; await ui.field('Source').fire('change'); }
      else if (interruption === 'library') ui.emit('photofindry:library-restored');
      else await ui.window.PhotoFindryPanels.show('people');
      release({ grantId: 'stale-folder-grant' }); await locating;
      assert(!ui.calls.some(call => call.action === 'locateSource')); assert.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

test('reopening Files keeps a completed chosen-folder review visible without rescanning the old import path', async () => {
  const source = importedSource();
  const ui = harness({ sources: [source], jobs: { jobs: [
    { id: 'completed-locate', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', state: 'completed', updatedAt: '2026-10-16T20:00:00Z' },
  ] } }, { prepareSourceConnection: { planId: 'retained-review', sourceId: source.id, rootId: 'root-a', count: 7 } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert(visiblePanelButtons(ui).includes('Review checked folder…'));
    assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
    await ui.findButton('Back to photos').click(); await ui.window.PhotoFindryPanels.show('sources');
    assert(visiblePanelButtons(ui).includes('Review checked folder…'));
    await ui.findButton('Review checked folder…').click();
    assert.deepEqual(ui.calls.filter(call => call.action === 'prepareSourceConnection'), [{ action: 'prepareSourceConnection', params: { sourceId: source.id, rootId: 'root-a' } }]);
    assert(!ui.calls.some(call => ['locateSource', 'confirmSourceConnection', 'checkSources'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a newer confirmed root or another root’s completed check cannot offer an unrelated reconnect review', async () => {
  const source = importedSource();
  for (const job of [
    { id: 'other-root', sourceRootId: 'root-b', sourceAction: 'locate', state: 'completed', updatedAt: '2026-10-16T21:00:00Z' },
    { id: 'confirmed', sourceRootId: 'root-a', sourceAction: 'confirmLocations', state: 'completed', updatedAt: '2026-10-16T21:00:00Z' },
    { id: 'stopped', sourceRootId: 'root-a', sourceAction: 'locate', state: 'cancelled', updatedAt: '2026-10-16T21:00:00Z' },
  ]) {
    const prior = job.sourceRootId === 'root-a' ? [{ id: 'old-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', state: 'completed', updatedAt: '2026-10-16T20:00:00Z' }] : [];
    const ui = harness({ sources: [source], jobs: { jobs: [...prior, { ...job, sourceId: source.id, kind: 'sourceRecovery' }] } });
    try { await ui.window.PhotoFindryPanels.show('sources'); assert(!visiblePanelButtons(ui).includes('Review checked folder…')); assert(!ui.calls.some(call => call.action === 'prepareSourceConnection')); }
    finally { await ui.close(); }
  }
});

test('a delayed folder-match plan cannot open a review after changing source, library or panel', async () => {
  for (const interruption of ['source', 'library', 'navigation']) {
    let release; const waiting = new Promise(resolve => { release = resolve; });
    const ui = harness({ sources: [importedSource(), { id: 'other-source', label: 'Other', roots: [] }] }, { prepareSourceConnection: () => waiting });
    try {
      await ui.window.PhotoFindryPanels.show('sources'); const reviewing = ui.findButton('Review originals').click(); await new Promise(resolve => setImmediate(resolve));
      if (interruption === 'source') { ui.field('Source').value = 'other-source'; await ui.field('Source').fire('change'); }
      else if (interruption === 'library') ui.emit('photofindry:library-restored');
      else await ui.window.PhotoFindryPanels.show('people');
      release({ planId: 'stale-plan', sourceId: 'imported-source', count: 4 }); await reviewing;
      assert(!ui.all().some(node => node.className.split(' ').includes('pfp-originals-review')));
      assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

test('accepting an old folder confirmation cannot reconnect after navigation supersedes it', async () => {
  const ui = harness({ sources: [importedSource()] }, { prepareSourceConnection: { planId: 'old-plan', sourceId: 'imported-source', count: 4 } });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    const confirming = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
    await ui.window.PhotoFindryPanels.show('people');
    const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change'); await ui.findButton('Confirm 4 locations').click(); await confirming;
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a newer native confirmLocations job without a root ID suppresses an older root-specific locate review', async () => {
  const source = importedSource();
  const ui = harness({ sources: [source], jobs: { jobs: [
    { id: 'old-locate', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', state: 'completed', updatedAt: '2026-10-16T20:00:00Z' },
    // Actual worker shape: confirm_source_connection stores sourceId + planId,
    // so its public job has no sourceRootId even after a partial confirmation.
    { id: 'native-confirm', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'completed', updatedAt: '2026-10-16T21:00:00Z' },
  ] } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert(source.needsReview > 0); assert(!visiblePanelButtons(ui).includes('Review checked folder…'));
    assert(visiblePanelButtons(ui).includes('Choose originals folder…'));
    assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
  } finally { await ui.close(); }
});

test('optional full-file comparison progress clearly states that it reads complete original contents', async () => {
  const source = importedSource(); const check = { id: 'compare-files', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', sourceVerifyContents: true, state: 'queued' };
  const ui = harness({ sources: [source], jobs: { jobs: [] } }, {
    prepareSourceConnection: { planId: 'comparison-plan', sourceId: source.id, rootId: 'root-a', count: 7, verificationCount: 7 },
    locateSource: () => { ui.state.jobs.jobs = [check]; return { submittedJob: check }; },
  });
  ui.window.PhotoFindry.pick = async () => ({ grantId: 'comparison-folder', locationLabel: '/Users/current/Photos' });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    const comparing = ui.findButton('Optional full-file comparison…').click(); await new Promise(resolve => setImmediate(resolve));
    await ui.findButton('Choose folder & compare').click(); await comparing;
    assert.deepEqual(ui.calls.find(call => call.action === 'locateSource').params, { sourceId: source.id, rootId: 'root-a', folderGrant: 'comparison-folder', verifyContents: true });
    const copy = ui.all().find(node => node.className === 'pfp-body').textContent;
    assert.match(copy, /Comparing complete original file contents/); assert.match(copy, /reads the photographs/);
    assert(!copy.includes('Photo contents are not read.')); assert.deepEqual(ui.errors, []);
    await ui.findButton('Back to photos').click(); await ui.window.PhotoFindryPanels.show('sources');
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /reads the photographs/);
  } finally { await ui.close(); }
});

test('starting another folder choice invalidates an old acknowledgement while the new picker or queue request waits', async () => {
  for (const phase of ['picker', 'queue']) {
    let release; const waiting = new Promise(resolve => { release = resolve; });
    const source = importedSource();
    const ui = harness({ sources: [source] }, { prepareSourceConnection: { planId: 'old-review', sourceId: source.id, rootId: 'root-a', count: 7 },
      locateSource: phase === 'queue' ? () => waiting : { submittedJob: { id: 'new-check' } } });
    ui.window.PhotoFindry.pick = async () => phase === 'picker' ? waiting : { grantId: 'new-folder' };
    try {
      await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
      const oldApproval = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
      const accept = ui.findButton('Confirm 7 locations');
      const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
      acknowledgement.checked = true; await acknowledgement.fire('change');
      const relocating = ui.findButton('Choose another folder…').click();
      // The detached old acknowledgement is deliberately delivered before the
      // newly chosen folder has even reached the worker's completed check.
      await accept.click(); await oldApproval; await new Promise(resolve => setImmediate(resolve));
      assert(!ui.calls.some(call => call.action === 'confirmSourceConnection'));
      release(phase === 'picker' ? { grantId: 'new-folder' } : { submittedJob: { id: 'new-check' } }); await relocating;
      assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

test('a busy previous folder review recovers automatically without confirming or starting another check', async () => {
  let attempts = 0;
  const source = importedSource();
  const ui = harness({ sources: [source] }, { prepareSourceConnection: () => {
    if (++attempts === 1) throw Error('A folder review is still finishing. Cancel that review or wait a moment, then try again.');
    return { planId: 'recovered-review', sourceId: source.id, rootId: 'root-a', count: 8 };
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const reviewing = ui.findButton('Review originals').click(); await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /continue automatically/);
    assert(visiblePanelButtons(ui).includes('Cancel review'));
    await reviewing;
    assert.equal(attempts, 2); assert(visiblePanelButtons(ui).includes('Confirm matching locations'));
    assert(!ui.calls.some(call => ['confirmSourceConnection', 'locateSource', 'checkSources'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a folder preparation failure offers a working retry that reaches its confirmation review', async () => {
  let attempts = 0; const source = importedSource();
  const ui = harness({ sources: [source] }, { prepareSourceConnection: () => {
    if (++attempts === 1) throw Error('The original folder is temporarily unavailable.');
    return { planId: 'available-again', sourceId: source.id, rootId: 'root-a', count: 3 };
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    assert(visiblePanelButtons(ui).includes('Retry folder review')); assert(visiblePanelButtons(ui).includes('Cancel review'));
    await ui.findButton('Retry folder review').click();
    assert.equal(attempts, 2); assert.equal(ui.findButton('Confirm matching locations').disabled, false);
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('Cancel review stops an in-flight native review and discards its late result', async () => {
  let finish; const waiting = new Promise(resolve => { finish = resolve; }); const source = importedSource();
  const ui = harness({ sources: [source] }, { prepareSourceConnection: () => waiting });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); const reviewing = ui.findButton('Review originals').click(); await new Promise(resolve => setImmediate(resolve));
    await ui.findButton('Cancel review').click();
    assert.deepEqual(ui.calls.filter(call => call.action === 'cancelSourceConnectionReview'), [{ action: 'cancelSourceConnectionReview', params: {} }]);
    finish({ planId: 'cancelled-plan', sourceId: source.id, rootId: 'root-a', count: 8 }); await reviewing;
    assert(!visiblePanelButtons(ui).includes('Confirm matching locations'));
    assert(visiblePanelButtons(ui).includes('Choose originals folder…'));
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('an inherited source review exposes cancellation even before a new folder action', async () => {
  const ui = harness({ sources: [importedSource()], storageJob: { kind: 'sourceReview', phase: 'preparing', running: true, message: 'Checking possible original locations…' } });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); assert(visiblePanelButtons(ui).includes('Cancel folder review'));
    await ui.findButton('Cancel folder review').click();
    assert.deepEqual(ui.calls.filter(call => call.action === 'cancelSourceConnectionReview'), [{ action: 'cancelSourceConnectionReview', params: {} }]);
    assert(!ui.calls.some(call => ['cancelTransfer', 'cancelSourceTransfer', 'confirmSourceConnection'].includes(call.action)));
  } finally { await ui.close(); }
});

test('confirmation follows its exact rootless job through policy changes and refreshes Files to the new path', async () => {
  const source = importedSource(); const confirmation = { id: 'own-confirm', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'running', message: 'Connecting originals…' };
  const ui = harness({ sources: [source], jobs: { jobs: [{ id: 'own-locate', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', state: 'completed' }] } }, {
    prepareSourceConnection: { planId: 'review-own', sourceId: source.id, rootId: 'root-a', count: 13, rootLocationLabel: '/Users/current/Photos' },
    confirmSourceConnection: () => {
      ui.state.jobs.jobs.push(confirmation); source.mode = 'online'; source.accessOriginals = true;
      ui.emit('photofindry:state', structuredClone(ui.state)); return { submittedJob: confirmation };
    },
  });
  try {
    ui.emit('photofindry:state', structuredClone(ui.state)); await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review checked folder…').click();
    const confirming = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
    const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change'); await ui.findButton('Confirm 13 locations').click(); await confirming;
    assert.equal(ui.all().find(node => node.id === 'advanced-panel').hidden, false);
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /Connecting originals folder/);
    assert(!visiblePanelButtons(ui).includes('Review checked folder…')); assert(!visiblePanelButtons(ui).includes('Confirm matching locations'));
    ui.state.jobs.jobs.push({ id: 'other-confirm', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'completed' });
    ui.emit('photofindry:state', structuredClone(ui.state)); await new Promise(resolve => setTimeout(resolve, 240));
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /Connecting originals folder/);
    confirmation.state = 'completed'; source.available = 13; source.status = 'available';
    ui.emit('photofindry:state', structuredClone(ui.state)); await new Promise(resolve => setTimeout(resolve, 240));
    // The final sources snapshot may follow the terminal Jobs event. Its later
    // path update must still reach the open Files panel without another click.
    source.roots[0].locationLabel = '/Users/current/Photos';
    ui.emit('photofindry:state', structuredClone(ui.state)); await new Promise(resolve => setTimeout(resolve, 240));
    const body = ui.all().find(node => node.className === 'pfp-body').textContent;
    assert.match(body, /Folder confirmation finished/); assert.match(body, /\/Users\/current\/Photos/);
    assert(!body.includes('/Users/other-mac/')); assert(!visiblePanelButtons(ui).includes('Review checked folder…'));
    assert.equal(ui.calls.filter(call => call.action === 'prepareSourceConnection').length, 1);
    assert.equal(ui.calls.filter(call => call.action === 'confirmSourceConnection').length, 1);
    assert.deepEqual(ui.errors, []); assert(!ui.notices.some(message => message.includes('Reopen the panel')));
  } finally { await ui.close(); }
});

test('source job progress updates controls without rebuilding folder choices', async () => {
  const source = importedSource(), job = { id: 'progress-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', sourceAction: 'locate', state: 'running', message: 'Checking 1 of 100', completed: 1, total: 100 };
  const ui = harness({ sources: [source], jobs: { jobs: [job] } });
  try {
    ui.emit('photofindry:state', structuredClone(ui.state)); await ui.window.PhotoFindryPanels.show('sources'); const chooser = ui.field('Source');
    job.message = 'Checking 50 of 100'; job.completed = 50; ui.emit('photofindry:state', structuredClone(ui.state));
    assert.equal(ui.field('Source'), chooser); assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /Checking 50 of 100/);
    assert(visiblePanelButtons(ui).includes('Stop')); assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
  } finally { await ui.close(); }
});

test('busy folder review retries are bounded and its visible retry can recover afterwards', async () => {
  let available = false, attempts = 0; const source = importedSource();
  const ui = harness({ sources: [source] }, { prepareSourceConnection: () => {
    attempts += 1; if (!available) throw Error('A folder review is still finishing. Cancel that review or wait a moment, then try again.');
    return { planId: 'after-drain', sourceId: source.id, rootId: 'root-a', count: 2 };
  } });
  try {
    await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    assert.equal(attempts, 6); assert(visiblePanelButtons(ui).includes('Retry folder review')); assert(visiblePanelButtons(ui).includes('Cancel review'));
    available = true; await ui.findButton('Retry folder review').click();
    assert.equal(attempts, 7); assert(visiblePanelButtons(ui).includes('Confirm matching locations'));
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection')); assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('a failed connection stays recoverable through its exact Retry job and completes without reconfirming', async () => {
  const source = importedSource(), failed = { id: 'failed-confirm', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'failed', message: 'The drive became unavailable.' };
  const ui = harness({ sources: [source], jobs: { jobs: [] } }, {
    prepareSourceConnection: { planId: 'retry-proof', sourceId: source.id, rootId: 'root-a', count: 6 },
    confirmSourceConnection: () => { ui.state.jobs.jobs.push(failed); return { submittedJob: failed }; },
    jobAction: params => { assert.equal(params.id, failed.id); assert.equal(params.action, 'retry'); failed.state = 'running'; ui.emit('photofindry:state', structuredClone(ui.state)); return {}; },
  });
  try {
    ui.emit('photofindry:state', structuredClone(ui.state)); await ui.window.PhotoFindryPanels.show('sources'); await ui.findButton('Review originals').click();
    const confirming = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
    const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change'); await ui.findButton('Confirm 6 locations').click(); await confirming;
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /Use Retry or Resume below/);
    await ui.findButton('Retry').click(); await new Promise(resolve => setTimeout(resolve, 240));
    failed.state = 'completed'; source.mode = 'online'; source.accessOriginals = true; source.available = 6;
    ui.emit('photofindry:state', structuredClone(ui.state)); await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.all().find(node => node.className === 'pfp-body').textContent, /Folder confirmation finished/);
    assert.equal(ui.calls.filter(call => call.action === 'confirmSourceConnection').length, 1);
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('job recovery recheck selects its returned root and unknown-root navigation clears an older choice',async()=>{
 const roots=[{id:'root-a',label:'A',path:'/A'},{id:'root-b',label:'B',path:'/B'}];
 const ui=harness({sources:[{id:'source-a',label:'Photos',roots}]},{recoverJobOriginals:{sourceId:'source-a',rootId:'root-b'}});
 try{
  await ui.window.PhotoFindryPanels.show('sources',{sourceId:'source-a',rootId:'root-a',jobId:'job-a'});
  assert.equal(ui.field('Saved originals folder').value,'root-a');
  await ui.findButton('Recheck originals for the selected job').click();
  assert.equal(ui.field('Saved originals folder').value,'root-b');
  await ui.window.PhotoFindryPanels.show('sources',{sourceId:'source-a',jobId:'unknown-root'});
  assert.equal(ui.field('Saved originals folder').value,'');
  assert(!ui.calls.some(call=>['confirmSourceConnection','confirmSourceMatch'].includes(call.action)));
 }finally{await ui.close();}
});

test('moved-folder confirmation carries the waiting job through both reviewed recovery stages', async () => {
  const source = importedSource();
  const check = { id: 'my-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', state: 'queued' };
  const plan = { planId: 'review-plan', sourceId: source.id, rootId: 'root-a', previousRootLocationLabel: source.roots[0].locationLabel,
    rootLocationLabel: '/Users/this-mac/pCloud Drive/Automatic Upload', count: 12, unresolved: 26947, examples: [{ relativePath: '2020/photo.jpg' }] };
  const ui = harness({ sources: [source], jobs: { jobs: [] } }, {
    locateSource: () => { ui.state.jobs.jobs.push(check); return { submittedJob: check }; }, prepareSourceConnection: plan,
    confirmSourceConnection: { submittedJob: { id: 'confirm-exact', sourceId: source.id, kind: 'sourceRecovery', sourceAction: 'confirmLocations', state: 'queued' } },
  });
  ui.window.PhotoFindry.pick = async kind => ({ grantId: 'originals-grant', locationLabel: plan.rootLocationLabel });
  try {
    await ui.window.PhotoFindryPanels.show('sources',{sourceId:source.id,rootId:'root-a',jobId:'waiting-job'}); ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await ui.findButton('Choose originals folder…').click();
    assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
    assert.equal(ui.findButton('Choose originals folder…').disabled, true);
    ui.state.jobs.jobs.push({ id: 'other-check', sourceId: source.id, sourceRootId: 'root-a', kind: 'sourceRecovery', state: 'running' });
    ui.window.PhotoFindryPanels.onState(structuredClone(ui.state)); ui.state.jobs.jobs[1].state = 'completed'; ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 240)); assert(!ui.calls.some(call => call.action === 'prepareSourceConnection'));
    check.state = 'completed'; ui.window.PhotoFindryPanels.onState(structuredClone(ui.state));
    await new Promise(resolve => setTimeout(resolve, 240));
    assert.deepEqual(ui.calls.filter(call => call.action === 'prepareSourceConnection'), [{ action: 'prepareSourceConnection', params: { sourceId: source.id, rootId: 'root-a' } }]);
    const review = ui.all().find(node => node.className.split(' ').includes('pfp-originals-review'));
    assert.match(review.textContent, /\/Users\/other-mac\/pCloud Drive\/Automatic Upload/); assert.match(review.textContent, /\/Users\/this-mac\/pCloud Drive\/Automatic Upload/);
    assert.match(review.textContent, /Other locations in this source still unresolved/);
    assert(!ui.calls.some(call => call.action === 'confirmSourceConnection'));
    const confirming = ui.findButton('Confirm matching locations').click(); await new Promise(resolve => setImmediate(resolve));
    const approval = ui.findButton('Confirm 12 locations'); assert.equal(approval.disabled, true);
    const acknowledgement = ui.all().find(node => node.tagName === 'LABEL' && node.textContent === 'I confirm this is the same originals folder.').children[0];
    acknowledgement.checked = true; await acknowledgement.fire('change'); await approval.click(); await confirming;
    assert.deepEqual(ui.calls.filter(call => call.action === 'confirmSourceConnection'), [{ action: 'confirmSourceConnection', params: { sourceId: source.id, planId: 'review-plan', confirmed: true, resumeJobId:'waiting-job' } }]);
    assert.equal(ui.calls.find(call=>call.action==='locateSource').params.resumeJobId,'waiting-job');
    assert(!ui.calls.some(call => ['addFolders', 'startModel', 'enqueueJob'].includes(call.action)));
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('Windows preview keeps Removed recoverable and hides unsupported permanent deletion', async () => {
  const ui=harness({}, {cleanupRemoved:{items:[{photo:{id:'removed-a',name:'Saved photo'},eligible:true}],totalCount:1,offset:0}});
  ui.window.PhotoFindry.supports=feature=>feature!=='managedDeletion';
  try{
    await ui.window.PhotoFindryPanels.show('removed');
    assert(!ui.all().some(node=>node.tagName==='BUTTON'&&['Delete selected permanently…','Empty Removed…'].includes(node.textContent)));
    assert(ui.all().some(node=>node.textContent.includes('Permanent deletion is unavailable')));
    const entry=ui.all().find(node=>node.tagName==='LABEL'&&node.textContent==='Select entry').children[0];entry.checked=true;await entry.click();
    await ui.findButton('Restore selected').click();
    assert(ui.calls.some(call=>call.action==='restoreLibraryEntries'&&JSON.stringify(call.params.photoIds)==='["removed-a"]'));
    assert(!ui.calls.some(call=>['prepareRemovedDeletion','deleteRemovedEntries'].includes(call.action)));
  }finally{await ui.close();}
});

test('an explicit face scan joining an owning job reports where the work is instead of a new queue', async () => {
  for (const [job, expected] of [
    [{ id: 'new-job', state: 'queued' }, 'Face scan queued for this photograph.'],
    [{ id: 'automatic', state: 'queued', reusedExisting: true }, 'Face discovery for these photographs is already queued or running. Its progress is in Jobs.'],
    [{ id: 'automatic', state: 'paused', reusedExisting: true }, 'These photographs are already in a paused face scan. Resume it in Jobs when ready; saved faces are kept.'],
  ]) {
    const ui = harness({ people: { people: [], faces: [] } }, { '/api/photo': () => ({ id: 'p', name: 'Portrait.jpg', faces: [] }), enqueueJob: () => job });
    try {
      await ui.window.PhotoFindryPanels.show('people', { photoId: 'p' });
      await ui.findButton('Scan faces in this photograph').click();
      assert.deepEqual(ui.calls.find(c => c.action === 'enqueueJob').params, { kind: 'faces', params: { photoIds: ['p'] } });
      assert.deepEqual(ui.notices, [expected]); assert.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

function actionableSource(action = 'reviewOriginals') {
  const source = automaticSource({ available: 42, needsReview: 20000 });
  Object.assign(source.roots[0], { photoCount: 60978, available: 42, needsReview: 20000,
    unchecked: 40936, recovery: { version: 1, phase: 'needsReview', action,
      title: 'Some originals need verification', message: 'Other verified photos can continue.' } });
  return source;
}

test('actionable source recovery exposes permission and retry directly without queue jobs', async () => {
  for (const [action, label, expected] of [['allowAccess', 'Allow folder access…', 'locateSource'], ['retry', 'Retry connection', 'retrySourceObservation']]) {
    const source = actionableSource(action); const ui = harness({ sources: [source] }, { locateSource: { submittedJob: { id: 'selection', sourceId: source.id, rootId: 'root-a', kind: 'sourceSelection', state: 'running', automaticLifecycleVersion: 1 } } });
    ui.window.PhotoFindry.pick = async () => ({ grantId: 'retained-native-choice', locationLabel: source.roots[0].locationLabel });
    try {
      await ui.window.PhotoFindryPanels.show('sources');
      await ui.findButton(label).click();
      assert.equal(ui.calls.filter(call => call.action === expected).length, 1);
      assert(!ui.calls.some(call => ['enqueueJob', 'jobAction', 'prepareSourceConnection'].includes(call.action)));
      assert.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

test('background folder review has progress, one inline acknowledgement, and one confirmation', async () => {
  const source = actionableSource(); const plan = { planId: 'review-one', sourceId: source.id, rootId: 'root-a', phase: 'ready', count: 20000, unresolved: 3 };
  let polls = 0;
  const ui = harness({ sources: [source] }, {
    prepareSourceConnection: { ...plan, phase: 'preparing', running: true, completed: 0, total: 60978 },
    sourceConnectionReview: () => { polls++; return plan; },
    confirmSourceConnection: { submittedJob: { id: 'only-confirmation' } },
  });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const opening = ui.findButton('Review originals').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.match(ui.all().find(node => node.className.includes('pfp-originals-review')).textContent, /Other photos can continue processing/);
    await opening;
    assert.equal(polls, 1);
    assert.deepEqual(ui.calls.find(call => call.action === 'prepareSourceConnection').params, { sourceId: source.id, rootId: 'root-a', background: true });
    const connect = ui.findButton('Connect 20,000 matching originals');
    assert.equal(connect.disabled, true);
    assert.equal(ui.calls.some(call => call.action === 'confirmSourceConnection'), false);
    const ack = ui.all().find(node => node.tagName === 'INPUT' && node.parentNode?.textContent.includes('These are the same originals.'));
    assert(ack); ack.checked = true; await ack.fire('change');
    await connect.click();
    assert.equal(ui.calls.filter(call => call.action === 'confirmSourceConnection').length, 1);
    assert.equal(ui.all().some(node => node.tagName === 'DIALOG' && node.open), false);
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('reopening an existing folder review polls its receipt without starting another review', async () => {
  const source = actionableSource();
  const ui = harness({ sources: [source], storageJob: { kind: 'sourceReview', running: true, sourceId: source.id, rootId: 'root-a', planId: 'durable-review' } }, {
    sourceConnectionReview: { planId: 'durable-review', sourceId: source.id, phase: 'ready', count: 5, unresolved: 0 },
  });
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    assert(ui.findButton('Connect 5 matching originals').disabled);
    assert.equal(ui.calls.filter(call => call.action === 'sourceConnectionReview').length, 1);
    assert.equal(ui.calls.filter(call => call.action === 'prepareSourceConnection').length, 0);
    await ui.findButton('Cancel review').click();
    assert.deepEqual(ui.calls.find(call => call.action === 'cancelSourceConnectionReview').params, { planId: 'durable-review' });
    assert.equal(ui.all().some(node => node.textContent === 'Connect 5 matching originals'), false);
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('lens builder searches use their own search lane and ignore superseded failures', async () => {
  const settles = [];
  const ui = harness({}, {
    showcaseLenses: { lenses: [], drafts: [], shootTypes: [] },
    showcaseLensExamples: { photos: [] },
    showcaseLensMeasurable: (params) => ({ measurable: params.photoIds }),
    '/api/library': () => new Promise((resolve, reject) => settles.push({ resolve, reject })),
  });
  try {
    await ui.window.PhotoFindryPanels.show('lenses');
    await ui.findButton('New lens').click();
    const query = ui.all().find((node) => node.tagName === 'INPUT' && /birthday cake/.test(node.placeholder || ''));
    assert(query, 'Missing lens example search field');
    query.value = 'sea';
    const first = ui.findButton('Find photos').click();
    query.value = 'aerial view of snow';
    const second = ui.findButton('Show other photos').click();
    const searches = ui.calls.filter((call) => call.action === '/api/library');
    assert.equal(searches.length, 2);
    for (const call of searches) assert.equal(call.params.searchLane, 'panel', 'gallery refreshes must not supersede the builder search');
    assert.deepEqual(searches.map((call) => call.params.query), ['sea', 'aerial view of snow']);
    settles[0].reject(new Error('The operation was cancelled.'));
    settles[1].resolve({ photos: [{ id: 'snow-1', caption: 'Aerial view of a snowy town' }], totalCount: 1 });
    await Promise.all([first, second]);
    assert.deepEqual(ui.errors, [], 'a superseded builder search is not an error');
    const tiles = ui.all().filter((node) => node.className.split(' ').includes('pfp-lens-tile'));
    assert.equal(tiles.length, 1); assert.match(tiles[0].textContent, /Aerial view of a snowy town$/);
  } finally { await ui.close(); }
});

test('the lens builder offers only examples a lens build can measure and keeps Generate disabled until three are ticked', async () => {
  // Matches whose preview the gallery would prepare on demand are not kept on
  // the record, so a lens build cannot measure them (the 0-of-6 drone failure).
  const measurable = new Set(['r1', 'a1', 'a2', 'a3', 'a4']);
  const photo = (id) => ({ id, caption: `Aerial view ${id}`, status: 'tagged' });
  const failed = { id: 'draft-1', status: 'failed', error: 'Only 0 of your example photos could be measured.', words: { title: 'Drone', statement: 'High aerial views over snowy fields and roads.', exemplars: ['a1', 'n9', 'a2'] } };
  const ui = harness({ settings: { modelConfigured: true, projectorConfigured: true } }, {
    showcaseLenses: { lenses: [], drafts: [failed], shootTypes: [] },
    showcaseLensExamples: { photos: [photo('r1'), photo('r2')], count: 24 },
    showcaseLensMeasurable: (params) => ({ measurable: params.photoIds.filter((id) => measurable.has(id)) }),
    '/api/library': () => ({ photos: ['a1', 'n1', 'a2', 'n2', 'a3', 'a4', 'n3'].map(photo), totalCount: 7 }),
    '/api/photo': (params) => photo(params.photoId),
    enqueueJob: { id: 'job-previews' },
  });
  const tiles = () => ui.all().filter((node) => node.className.split(' ').includes('pfp-lens-tile'));
  const tileIds = () => tiles().map((node) => node.children.at(-1).textContent.replace('Aerial view ', ''));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  try {
    await ui.window.PhotoFindryPanels.show('lenses');
    await ui.findButton('Make it again').click();
    await settle();
    // The failed draft's unmeasurable example is left out with a reason.
    assert.deepEqual(ui.calls.find((call) => call.action === 'showcaseLensMeasurable').params, { photoIds: ['a1', 'n9', 'a2'] });
    assert.match(ui.all().map((node) => node._text).join(' '), /1 of the earlier examples has no saved preview the lens can measure/);
    assert.equal(ui.calls.some((call) => call.action === '/api/photo' && call.params.photoId === 'n9'), false);
    // Related search: only measurable matches become tiles; the rest are counted.
    assert.deepEqual(tileIds().sort(), ['a1', 'a2', 'a3', 'a4']);
    const chosenOnly = tiles().filter((node) => node.children[0].checked).map((node) => node.children.at(-1).textContent);
    assert.deepEqual(chosenOnly.sort(), ['Aerial view a1', 'Aerial view a2']);
    assert.match(ui.all().map((node) => node._text).join(' '), /3 matches are not shown: a lens learns only from photos with a saved preview/);
    const generate = ui.findButton('Generate rules');
    assert.equal(generate.disabled, true, 'two examples cannot start a build');
    const a3 = tiles().find((node) => node.children.at(-1).textContent === 'Aerial view a3');
    a3.children[0].checked = true; await a3.children[0].fire('change');
    assert.equal(generate.disabled, false, 'three measurable examples can start a build');
    a3.children[0].checked = false; await a3.children[0].fire('change');
    assert.equal(generate.disabled, true);
    // The hidden matches have a direct next action: an ordinary previews job.
    await ui.findButton('Prepare their previews').click();
    assert.deepEqual(ui.calls.find((call) => call.action === 'enqueueJob').params, { kind: 'previews', params: { photoIds: ['n1', 'n2', 'n3'] } });
    // Random examples are checked the same way.
    const query = ui.all().find((node) => node.tagName === 'INPUT' && String(node.placeholder || '').startsWith('children birthday'));
    query.value = '';
    await ui.findButton('Find photos').click();
    assert.deepEqual(tileIds().filter((id) => id.startsWith('r')), ['r1']);
    assert.equal(ui.all().some((node) => node.className.split(' ').includes('pfp-lens-hidden') && !node.hidden), false, 'a new search clears the hidden count');
    assert.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});

test('location history compaction is confirmed, runs in resumable slices and offers reclaiming freed catalog space', async () => {
  const slices = [
    { cursor: 512, lastEntry: 1024, checked: 512, removed: 500, done: false },
    { cursor: 1024, lastEntry: 1024, checked: 512, removed: 400, done: true },
  ];
  const ui = harness({}, {
    sourceDetails: { candidates: [], canUndo: true, totalCount: 0, compactHistory: true, catalogFreeBytes: 3 * 1024 ** 3 },
    compactSourceHistory: () => slices.shift(),
    reclaimCatalogSpace: { reclaimed: 3 * 1024 ** 3, before: 4 * 1024 ** 3, after: 1024 ** 3, freeBytes: 0 },
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const sourceId = ui.state.sources[0].id;
    const pending = ui.findButton('Compact location history…').click(); await tick();
    const dialog = ui.all().find((node) => node.tagName === 'DIALOG');
    assert.match(dialog.textContent, /Undo last source relocation are kept/);
    assert(!ui.calls.some((call) => call.action === 'compactSourceHistory'), 'nothing runs before confirmation');
    await ui.findButton('Compact history').click(); await pending;
    assert.deepEqual(ui.calls.filter((call) => call.action === 'compactSourceHistory').map((call) => call.params), [
      { sourceId, offset: 0, confirmed: true }, { sourceId, offset: 512, confirmed: true },
    ]);
    assert(ui.notices.includes('Location history compacted: 900 repeated history entries removed.'));
    const reclaim = ui.findButton('Reclaim 3.0 GB of catalog space…').click(); await tick();
    assert(!ui.calls.some((call) => call.action === 'reclaimCatalogSpace'));
    await ui.findButton('Reclaim space').click(); await reclaim;
    assert.deepEqual(ui.calls.find((call) => call.action === 'reclaimCatalogSpace').params, { confirmed: true });
    assert(ui.notices.includes('Catalog space reclaimed: 3.0 GB returned to the disk.'));
  } finally { await ui.close(); }
});

test('a refused compaction slice keeps completed removals, explains the next step and restores the action', async () => {
  let calls = 0;
  const ui = harness({}, {
    sourceDetails: { candidates: [], canUndo: true, totalCount: 0, compactHistory: true, catalogFreeBytes: 0 },
    compactSourceHistory: () => {
      calls += 1;
      if (calls === 1) return { cursor: 512, lastEntry: 4096, checked: 512, removed: 12, done: false };
      throw Error('Pause processing and let current library work finish in Jobs, then try again. Completed history cleanup is kept.');
    },
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    await ui.window.PhotoFindryPanels.show('sources');
    const pending = ui.findButton('Compact location history…').click(); await tick();
    await ui.findButton('Compact history').click(); await pending;
    assert.equal(calls, 2);
    assert(ui.notices.includes('Compaction stopped: 12 repeated history entries removed. Run it again to continue.'));
    assert(ui.errors.some((message) => /Pause processing/.test(message)));
    assert(ui.findButton('Compact location history…'), 'the action is offered again');
    assert(!ui.all().some((node) => node.tagName === 'BUTTON' && /Reclaim/.test(node.textContent)), 'no reclaim offer below the threshold');
  } finally { await ui.close(); }
});
