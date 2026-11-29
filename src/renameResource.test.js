import { webcrypto } from 'crypto';
import { renameResource } from './renameResource';
import { parseRdf } from './folderRenameRdf';
import { root, aclFor, blobText, podFixture } from './testSupport/podFilesFixture';

const source = root+'report.txt', name = 'renamed.txt', target = root+name;
const aclNs = 'http://www.w3.org/ns/auth/acl#';
const policy = '@prefix acl: <'+aclNs+'>. <#rule> a acl:Authorization; acl:accessTo <'+source+'>; acl:agent <'+source+'-reader#me>; acl:mode acl:Read.';
beforeAll(() => { Object.defineProperty(globalThis, 'crypto', {value:webcrypto, configurable:true}); });
function fixture() {
  const pod = podFixture(), reload = jest.fn();
  pod.put(source,'private bytes');
  const run = (newName = name) => renameResource({url:source,parentUrl:root,name:newName,fetcher:pod.fetcher,reload});
  return {pod,run,reload};
}
test('unchanged names do not read, write or delete',async () => {
  const {pod,run} = fixture();
  expect(await run('report.txt')).toBe(false);
  expect(pod.requests).toEqual([]);
});
test.each(['failed read','acl denied','weak version','missing version','collision','conditional conflict'])(
  '%s never deletes the source',async condition => {
    const {pod,run} = fixture();
    if (condition === 'collision') pod.put(target,'existing');
    if (condition === 'weak version') pod.files.get(source).tag = 'W/"old"';
    if (condition === 'missing version') pod.files.get(source).tag = '';
    pod.before = ({method,url}) => {
      if (condition === 'failed read' && url === source) return 503;
      if (condition === 'acl denied' && url === aclFor(source)) return 403;
      if (condition === 'conditional conflict' && method === 'PUT' && url === target) { pod.put(target,'concurrent'); }
    };
    await expect(run()).rejects.toThrow();
    expect(await pod.text(source)).toBe('private bytes');
    expect(pod.requests.some(r => r.method === 'DELETE' && r.url === source)).toBe(false);
    if (condition === 'collision') expect(await pod.text(target)).toBe('existing');
    if (condition === 'conditional conflict') expect(await pod.text(target)).toBe('concurrent');
});
test('inherited access stays inherited, with exclusive creation and versioned removal',async () => {
  const {pod,run,reload} = fixture();
  const originalTag = pod.files.get(source).tag;
  await run();
  expect(await pod.text(target)).toBe('private bytes');
  expect(pod.files.has(aclFor(target))).toBe(false);
  expect(pod.requests.find(r => r.method === 'PUT').headers.get('If-None-Match')).toBe('*');
  expect(pod.requests.find(r => r.method === 'DELETE' && r.url === source).headers.get('If-Match')).toBe(originalTag);
  expect(reload).toHaveBeenCalledWith(root);
});
test('copies explicit rules before data, preserves WebIDs and uses the advertised ACL URLs',async () => {
  const {pod,run} = fixture();
  pod.put(aclFor(source),policy,'text/turtle');
  let protectedWrite = false;
  pod.before = async ({url,method,body}) => {
    if (url === target && method === 'PUT' && await blobText(body) === 'private bytes') {
      const quads = parseRdf(await pod.text(aclFor(target)),aclFor(target));
      expect(quads.some(q => q.subject.value === aclFor(target)+'#rule' && q.predicate.value === aclNs+'accessTo' && q.object.value === target)).toBe(true);
      expect(quads.some(q => q.predicate.value === aclNs+'agent' && q.object.value === source+'-reader#me')).toBe(true);
      protectedWrite = true;
    }
  };
  await run();
  expect(protectedWrite).toBe(true);
  expect(pod.files.has(source)).toBe(false);
});
test.each(['unknown destination policy','ACL write denied','source policy changed'])('%s protects the original and withholds its contents',async scenario => {
  const {pod,run} = fixture();
  pod.put(aclFor(source),policy,'text/turtle');
  if (scenario === 'unknown destination policy') pod.put(aclFor(target),'','text/turtle');
  pod.before = ({url,method}) => {
    if (scenario === 'ACL write denied' && method === 'PUT' && url === aclFor(target)) return 403;
    if (scenario === 'source policy changed' && method === 'PUT' && url === aclFor(target)) pod.put(aclFor(source),'','text/turtle');
  };
  await expect(run()).rejects.toThrow();
  expect(await pod.text(source)).toBe('private bytes');
  if (pod.files.has(target)) expect(await pod.text(target)).not.toBe('private bytes');
});
