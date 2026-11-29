import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ShareFileModal from './ShareFileModal';

const guest = 'https://example.test/guest#me';
function show(props = {}) {
  const onShare = jest.fn().mockResolvedValue(true);
  render(<ShareFileModal show onClose={() => {}} onRemove={() => {}} onShare={onShare} {...props}/>);
  fireEvent.change(screen.getByLabelText('WebID'), {target:{value:guest}});
  return onShare;
}
test('a new recipient receives read permission by default', async () => {
  const onShare = show();
  expect(screen.getByLabelText('Read file')).toBeChecked();
  expect(screen.getByLabelText('Manage permissions')).not.toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:'Share'}));
  await waitFor(() => expect(screen.getByLabelText('WebID')).toHaveValue(''));
  expect(onShare).toHaveBeenCalledWith(guest,{read:true,append:false,write:false,control:false});
});
test('sharing cannot accidentally replace the current owner’s permissions', () => {
  const onShare = show({ownWebId:guest});
  expect(screen.getByRole('button',{name:'Share'})).toBeDisabled();
  expect(onShare).not.toHaveBeenCalled();
});
test('write implies append, permission administration stays a separate choice', async () => {
  const onShare = show();
  fireEvent.click(screen.getByLabelText('Write data'));
  expect(screen.getByLabelText('Append data')).toBeChecked();
  expect(screen.getByLabelText('Manage permissions')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('Manage permissions'));
  fireEvent.click(screen.getByRole('button',{name:'Share'}));
  await waitFor(() => expect(screen.getByLabelText('WebID')).toHaveValue(''));
  expect(onShare).toHaveBeenCalledWith(guest,{read:true,append:true,write:true,control:true});
});
test('existing grants are visible and a failed save preserves the controls',async () => {
  show({existing:[{webId:guest,access:{read:true,append:true,write:false,control:false}}],
    onShare:jest.fn().mockResolvedValue(false)});
  expect(screen.getByText('Read file, Append data')).toBeInTheDocument();
  expect(screen.getByLabelText('Append data')).toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:'Share'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Sharing failed.');
  expect(screen.getByLabelText('WebID')).toHaveValue(guest);
});
