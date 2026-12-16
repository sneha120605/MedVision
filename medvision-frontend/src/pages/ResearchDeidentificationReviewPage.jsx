import { CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import AuthenticatedImage from '../components/AuthenticatedImage';
import { apiRequest } from '../lib/api';
import './ResearchDeidentificationReviewPage.css';

function categoryName(value) {
  return ({
    glioma: 'Glioma',
    meningioma: 'Meningioma',
    pituitary: 'Pituitary',
    notumor: 'No Tumor',
  })[value] || 'Not available';
}

export default function ResearchDeidentificationReviewPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reloadId, setReloadId] = useState(0);
  const [workingId, setWorkingId] = useState('');
  const [selectedFiles, setSelectedFiles] = useState({});
  const [attestations, setAttestations] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/admin/research-review')
      .then((result) => {
        if (active) {
          setItems(result.items || []);
          setError('');
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Unable to load research review cases.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reloadId]);

  async function approve(item) {
    const file = selectedFiles[item.case_id];
    if (!file || !attestations[item.case_id]) return;

    setWorkingId(item.case_id);
    setError('');
    setNotice('');
    try {
      const body = new FormData();
      body.append('reviewed_image', file);
      body.append('reviewer_attestation', 'true');
      await apiRequest(`/admin/research-review/${encodeURIComponent(item.case_id)}/approve`, {
        method: 'POST',
        body,
      });
      setNotice(`Case ${item.case_id} was approved. Its de-identified copy is now available in the Researcher Dataset.`);
      setSelectedFiles((current) => {
        const next = { ...current };
        delete next[item.case_id];
        return next;
      });
      setAttestations((current) => ({ ...current, [item.case_id]: false }));
      setLoading(true);
      setReloadId((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message || 'Unable to approve this research case.');
    } finally {
      setWorkingId('');
    }
  }

  return (
    <>
      <div className="portal-page-header">
        <div>
          <p className="portal-eyebrow">ADMINISTRATION · PRIVACY REVIEW</p>
          <h1>Research de-identification review</h1>
          <p className="portal-page-description">
            Review the staged image and upload a clean copy before a consented case can enter the Researcher Dataset.
          </p>
        </div>
        <div className="portal-page-actions">
          <button
            className="portal-button secondary"
            type="button"
            onClick={() => { setLoading(true); setReloadId((current) => current + 1); }}
            disabled={loading}
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      <div className="research-review-privacy-notice">
        <ShieldCheck size={18} />
        <p>
          <strong>Restricted reviewer view.</strong> Pending images may contain identifying text and are visible only to the configured administrator. Researchers receive no image or case details until a clean copy is reviewed and approved. Patient names, email addresses, and account IDs are not shown here.
        </p>
      </div>

      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p className="auth-success" role="status"><CheckCircle2 size={17} />{notice}</p>}
      {loading ? (
        <p className="researcher-loading" role="status">Loading consented cases awaiting review…</p>
      ) : items.length === 0 && !error ? (
        <section className="portal-panel research-review-empty">
          <ShieldCheck size={24} />
          <h2>No cases awaiting review</h2>
          <p>New cases appear here after explicit patient consent and completed analysis. They remain unavailable to researchers until approved.</p>
        </section>
      ) : items.length > 0 ? (
        <div className="research-review-list">
          {items.map((item) => (
            <article className="portal-panel research-review-card" key={item.case_id}>
              <header className="research-review-card-header">
                <div>
                  <p className="portal-eyebrow">ANONYMOUS RESEARCH CASE</p>
                  <h2>{item.case_id}</h2>
                </div>
                <span className="research-review-status">Pending review</span>
              </header>

              <p className="research-review-category">AI category: {categoryName(item.predicted_category)}</p>
              <AuthenticatedImage
                src={item.image_url}
                alt={`Staged MRI image for anonymous case ${item.case_id}`}
                className="research-review-image"
              />

              <label className="research-review-file">
                Upload reviewed, de-identified image copy
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    setSelectedFiles((current) => ({ ...current, [item.case_id]: file || null }));
                  }}
                />
              </label>
              <p className="research-review-help">
                Remove or obscure any burned-in names, dates of birth, facility labels, or other identifying text before uploading. The server re-encodes the copy to strip file metadata.
              </p>
              {selectedFiles[item.case_id] && (
                <p className="research-review-selected-file">Selected: {selectedFiles[item.case_id].name}</p>
              )}
              <label className="research-review-attestation">
                <input
                  type="checkbox"
                  checked={Boolean(attestations[item.case_id])}
                  onChange={(event) => setAttestations((current) => ({
                    ...current,
                    [item.case_id]: event.target.checked,
                  }))}
                />
                <span>I inspected the image and confirm the uploaded copy contains no patient-identifying information.</span>
              </label>
              <button
                className="portal-button primary"
                type="button"
                disabled={!selectedFiles[item.case_id] || !attestations[item.case_id] || Boolean(workingId)}
                onClick={() => approve(item)}
              >
                <CheckCircle2 size={16} />
                {workingId === item.case_id ? 'Approving…' : 'Approve de-identified copy'}
              </button>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
