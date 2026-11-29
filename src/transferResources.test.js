import { transferResources } from './transferResources';
import { podFixture, root } from './testSupport/podFilesFixture';

const archive = root + 'archive/', file = root + 'a.txt';
function setup() {
  const pod = podFixture();
  pod.put(archive, '', 'text/turtle');
  pod.put(file, 'original');
  const run = (urls = [file], targetFolder = archive, copy = false) =>
    transferResources({urls, targetFolder, sourceFolder:root, copy, fetcher:pod.fetcher});
  return {pod, run};
}
test.each([false, true])('a 503 source read writes nothing (copy=%s)',async copy => {
  const {pod,run} = setup();
  pod.before = ({method,url}) => method === 'GET' && url === file ? 503 : null;
  await expect(run([file], archive, copy)).rejects.toThrow();
  expect(await pod.text(file)).toBe('original');
  expect(pod.requests.some(r => ['PUT','DELETE'].includes(r.method))).toBe(false);
});
test('moving to the same folder is a no-op, and a colliding destination is preserved',async () => {
  const {pod,run} = setup();
  await run([file],root);
  expect(pod.requests).toHaveLength(0);
  pod.put(archive + 'a.txt','already there');
  await expect(run()).rejects.toThrow(/already exists/);
  expect(await pod.text(archive+'a.txt')).toBe('already there');
  expect(await pod.text(file)).toBe('original');
});
test('a file with a reserved URL character moves intact, a copy leaves its source',async () => {
  const {pod,run} = setup();
  const name = 'report%23one%3F.csv';
  pod.put(root+name,'CSV bytes');
  await run([root+name]);
  expect(await pod.text(archive+name)).toBe('CSV bytes');
  expect(pod.files.has(root+name)).toBe(false);
  await run([file],archive,true);
  expect(await pod.text(file)).toBe('original');
  expect(await pod.text(archive+'a.txt')).toBe('original');
});
test.each(['added','edited','destination'])('a concurrent change is retained (%s)',async kind => {
  const {pod,run} = setup();
  const source = root+'history/', measurement = source+'one.txt';
  pod.put(source,'','text/turtle'); pod.put(measurement,'one');
  let listings = 0, changed = false;
  pod.before = ({method,url}) => {
    if (method === 'GET' && url === source && ++listings === 2) {
      if (kind === 'added') pod.put(source+'two.txt','two');
      if (kind === 'edited') pod.put(measurement,'updated');
    }
    if (kind === 'destination' && method === 'HEAD' && url === archive+'history/one.txt' && !changed) {
      changed = true; pod.put(url,'replaced');
    }
  };
  await expect(run([source])).rejects.toThrow();
  expect(pod.requests.some(r => r.method === 'DELETE')).toBe(false);
  if (kind === 'added') expect(await pod.text(source+'two.txt')).toBe('two');
  expect(await pod.text(measurement)).toBe(kind === 'edited' ? 'updated' : 'one');
});
test('a new member arriving during cleanup is kept and never added to the deletion plan',async () => {
  const {pod,run} = setup();
  const dir = root+'measurements/';
  pod.put(dir,'','text/turtle'); pod.put(dir+'old','first');
  pod.before = ({method,url}) => { if (method === 'DELETE' && url === dir+'old') pod.put(dir+'new','new'); };
  await expect(run([dir])).rejects.toThrow(/Folder contents changed/);
  expect(await pod.text(dir+'new')).toBe('new');
  expect(await pod.text(archive+'measurements/old')).toBe('first');
});
test('successful folder moves retain nesting and empty containers and reject self nesting',async () => {
  const {pod,run} = setup();
  const dir = root+'project/';
  pod.put(dir,'','text/turtle'); pod.put(dir+'empty/','','text/turtle'); pod.put(dir+'data','example');
  await expect(run([dir], dir)).rejects.toThrow(/itself/);
  await run([dir]);
  expect(pod.files.has(dir)).toBe(false);
  expect(pod.files.has(archive+'project/empty/')).toBe(true);
  expect(await pod.text(archive+'project/data')).toBe('example');
});
test('a same-length but different destination never authorizes removal', async () => {
  const {pod,run} = setup();
  let changed = false;
  pod.before = ({method,url}) => {
    if (method === 'GET' && url === archive+'a.txt' && !changed) {
      changed = true;
      pod.put(url,'damaged!');
    }
  };
  await expect(run()).rejects.toThrow(/verified/);
  expect(await pod.text(file)).toBe('original');
  expect(pod.requests.some(r => r.method === 'DELETE')).toBe(false);
});
