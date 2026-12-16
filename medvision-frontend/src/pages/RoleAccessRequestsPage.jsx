import { CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import './RoleAccessRequestsPage.css';

function formatRequestedAt(value) {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

export default function RoleAccessRequestsPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [workingId, setWorkingId] = useState('');
  const [reloadId, setReloadId] = useState(0);

  useEffect(() => {
    let active = true;
    apiRequest('/admin/role-access-requests')
      .then((result) => {
        if (active) {
          setItems(result.items || []);
          setError('');
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Unable to load role access requests.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reloadId]);

  async function review(requestId, decision) {
    setWorkingId(requestId);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/admin/role-access-requests/${encodeURIComponent(requestId)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setNotice(decision === 'approved'
        ? 'Request approved. The role was added to the existing account.'
        : 'Request rejected. Existing account access was not changed.');
      setLoading(true);
      setReloadId((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message || 'Unable to review this request.');
    } finally {
      setWorkingId('');
    }
  }

  return (
    <>
      <div className="portal-page-header">
        <div>
          <p className="portal-eyebrow">ADMINISTRATION</p>
          <h1>Portal access requests</h1>
          <p className="portal-page-description">
            Review additional-role requests. Approval updates the existing account; it never creates another user.
          </p>
        </div>
        <div className="portal-page-actions">
          <button className="portal-button secondary" type="button" onClick={() => { setLoading(true); setReloadId((current) => current + 1); }} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      <div className="researcher-notice">
        <ShieldCheck size={16} />
        Approval changes only the authorized-role list and the requested portal profile. Patient records and consent are untouched.
      </div>

      <section className="portal-panel">
        <div className="portal-panel-header">
          <div>
            <h2>Pending requests</h2>
            <p>{items.length} request{items.length === 1 ? '' : 's'} awaiting review</p>
          </div>
        </div>

        {error && <p className="auth-error" role="alert">{error}</p>}
        {notice && <p className="auth-success" role="status"><CheckCircle2 size={17} />{notice}</p>}
        {loading ? (
          <p className="researcher-loading" role="status">Loading access requests…</p>
        ) : !items.length ? (
          <div className="portal-empty-state">
            <span className="portal-empty-icon"><ShieldCheck size={22} /></span>
            <h3>No pending requests</h3>
            <p>New verified portal access requests will appear here.</p>
          </div>
        ) : (
          <div className="role-access-request-list">
            {items.map((item) => (
              <article className="role-access-request-card" key={item.request_id}>
                <div>
                  <p className="portal-eyebrow">{item.requested_role} portal access</p>
                  <h3>{item.name || 'MedVision user'}</h3>
                  <p>{item.email}</p>
                  {item.research_institution && <p>Institution: {item.research_institution}</p>}
                  {item.research_interests?.length > 0 && <p>Research interests: {item.research_interests.join(', ')}</p>}
                  <small>Requested {formatRequestedAt(item.requested_at)}</small>
                </div>
                <div className="role-access-request-actions">
                  <button
                    className="portal-button primary"
                    type="button"
                    onClick={() => review(item.request_id, 'approved')}
                    disabled={Boolean(workingId)}
                  >
                    <CheckCircle2 size={15} /> {workingId === item.request_id ? 'Saving…' : 'Approve'}
                  </button>
                  <button
                    className="portal-button secondary"
                    type="button"
                    onClick={() => review(item.request_id, 'rejected')}
                    disabled={Boolean(workingId)}
                  >
                    <XCircle size={15} /> Reject
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
