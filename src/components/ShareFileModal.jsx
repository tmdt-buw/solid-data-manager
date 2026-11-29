import React, { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { useI18n } from "../i18n";
import "./Modal.css";

const modes = [
  ["read", "Read file"], ["append", "Append data"],
  ["write", "Write data"], ["control", "Manage permissions"],
];
const readOnly = { read: true, append: false, write: false, control: false };

const ShareFileModal = ({ show, onClose, onShare, onRemove, existing = [], multiple = false, ownWebId }) => {
  const { t } = useI18n();
  const [webId, setWebId] = useState("");
  const [access, setAccess] = useState(readOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = { ...access, append: access.append || access.write };
  const isSelf = Boolean(webId.trim()) && webId.trim() === ownWebId;

  const updateWebId = value => {
    setWebId(value);
    setError("");
    const match = existing.find(agent => agent.webId === value.trim());
    setAccess(match && !multiple ? { ...match.access } : readOnly);
  };

  const handleSubmit = async () => {
    if (busy || isSelf || !webId.trim() || !Object.values(selected).some(Boolean)) return;
    setBusy(true);
    setError("");
    try {
      if (await onShare(webId.trim(), selected)) updateWebId("");
      else setError("Sharing failed.");
    } finally { setBusy(false); }
  };

  if (!show) return null;
  return (
    <div className="modal-overlay sdm-modal-overlay">
      <div className="modal-box" role="dialog" aria-modal="true" aria-label={t("Share")}>
        <div className="modal-header">
          <span className="modal-title">{t("Share")}</span>
          <button className="modal-close" onClick={onClose} disabled={busy} aria-label={t("Close")}>&times;</button>
        </div>
        <div className="modal-body">
          {existing.length > 0 && (
            <div className="form-group">
              <span className="modal-label">{t(multiple ? "Access on the first selected item" : "Current Access")}</span>
              <ul className="acl-list">
                {existing.map(({ webId: id, access: granted }) => (
                  <li key={id} className="acl-item">
                    <span className="acl-webid" translate="no">{id}</span>
                    <span className="acl-perms">{modes.filter(([key]) => granted[key]).map(([, label]) => t(label)).join(", ") || t("No access")}</span>
                    <button type="button" className="acl-remove" disabled={busy} onClick={() => onRemove(id)} aria-label={t("Remove access")}>
                      <FontAwesomeIcon icon={faTrash} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="form-group">
            <label htmlFor="share-webid" className="modal-label">WebID</label>
            <input id="share-webid" type="text" className="modal-input" disabled={busy}
              placeholder="https://user.example/profile#me" value={webId} onChange={e => updateWebId(e.target.value)} />
            {isSelf && <p role="status">{t("Enter the WebID of another person.")}</p>}
          </div>
          <fieldset className="sdm-share-permissions" disabled={busy}>
            <legend>{t("Permissions")}</legend>
            {modes.map(([key, label]) => (
              <label key={key}><input type="checkbox" checked={Boolean(selected[key])}
                disabled={key === "append" && access.write} onChange={e => setAccess({ ...access, [key]: e.target.checked })} />
                {t(label)}</label>
            ))}
          </fieldset>
          {multiple && <p>{t("These permissions apply to all selected items.")}</p>}
          {error && <p role="alert" className="sdm-rename-error">{t(error)}</p>}
        </div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>{t("Cancel")}</button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={busy || isSelf || !webId.trim() || !Object.values(selected).some(Boolean)}>
            {t("Share")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShareFileModal;
