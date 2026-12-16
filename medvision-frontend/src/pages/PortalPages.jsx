import {
  RotateCcw,
ZoomIn,
ZoomOut,
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  BarChart3,
  Bookmark,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  FileClock,
  FileImage,
  FileText,
  Filter,
  HardDrive,
  HeartHandshake,
  Info,
  LockKeyhole,
  MessageCircle,
  Microscope,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Stethoscope,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import AuthenticatedImage from '../components/AuthenticatedImage';
import { apiFetch, apiRequest, clearAuthSession, downloadFile } from '../lib/api';

function PageHeader({ eyebrow, title, description, children }) {
  return (
    <div className="portal-page-header">
      <div><p className="portal-eyebrow">{eyebrow}</p><h1>{title}</h1><p className="portal-page-description">{description}</p></div>
      {children && <div className="portal-page-actions">{children}</div>}
    </div>
  );
}

function Panel({ title, description, action, children, className = '' }) {
  return (
    <section className={`portal-panel ${className}`}>
      {(title || description || action) && <div className="portal-panel-header"><div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{action}</div>}
      {children}
    </section>
  );
}

function MetricCard({ label, value = '—', note, icon: Icon, tone = 'blue' }) {
  return <article className={`portal-metric-card ${tone}`}><div className="portal-metric-top"><span>{label}</span><Icon size={18} /></div><strong>{value}</strong><small>{note}</small></article>;
}

function EmptyState({ icon: Icon = FileImage, title, description, action }) {
  return <div className="portal-empty-state"><span className="portal-empty-icon"><Icon size={22} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

function PlaceholderVisual({ label = 'IMAGE PREVIEW UNAVAILABLE', className = '' }) {
  return <div className={`portal-placeholder-visual ${className}`}><div className="portal-placeholder-grid" /><Brain size={33} strokeWidth={1.2} /><span>{label}</span></div>;
}

function DemoLabel({ children = 'DEMO PLACEHOLDER' }) {
  return <span className="portal-demo-label"><span />{children}</span>;
}

function PatientDashboard() {
  const { patientProfile } = useOutletContext();
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [uploadFilter, setUploadFilter] = useState('all');
  const [loadedRequest, setLoadedRequest] = useState('');
  const [notice, setNotice] = useState('');
  const [previewReport, setPreviewReport] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const manualRefresh = useRef(false);
  const previewRequest = useRef(0);
  const requestKey = `${refresh}:${uploadFilter}`;

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (uploadFilter !== 'all') params.set('upload_status', uploadFilter);
    const query = params.toString();
    apiRequest(`/patient/dashboard${query ? `?${query}` : ''}`)
      .then((data) => {
        if (active) {
          setDashboard(data);
          setError('');
          setLoadedRequest(requestKey);
          if (manualRefresh.current) {
            setNotice(`Dashboard refreshed at ${new Date().toLocaleTimeString()}.`);
            manualRefresh.current = false;
          }
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
          setLoadedRequest(requestKey);
          manualRefresh.current = false;
        }
      });
    return () => { active = false; };
  }, [refresh, uploadFilter, requestKey]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const loading = loadedRequest !== requestKey;
  const latest = dashboard?.latest_analysis;
  const displayName = patientProfile?.name || dashboard?.name;
  const recentUploads = dashboard?.recent_uploads || [];
  const recentAnalyses = dashboard?.recent_analyses || [];
  const recentReports = dashboard?.recent_reports || [];

  function refreshDashboard() {
    manualRefresh.current = true;
    setNotice('');
    setRefresh((current) => current + 1);
  }

  async function deleteUpload(upload) {
    if (!window.confirm(`Delete "${upload.file_name}" and its linked analysis, reports, and consent record? This cannot be undone.`)) return;
    setError('');
    setNotice('');
    try {
      await apiRequest(`/patient/analyses/${upload.analysis_id}`, { method: 'DELETE' });
      setNotice(`Deleted ${upload.file_name} and its linked records.`);
      setRefresh((current) => current + 1);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function toggleReportPreview(report) {
    if (previewReport?.report_id === report.report_id) {
      previewRequest.current += 1;
      setPreviewReport(null);
      setPreviewUrl('');
      setPreviewError('');
      setPreviewLoading(false);
      return;
    }

    const requestId = ++previewRequest.current;
    setPreviewReport(report);
    setPreviewUrl('');
    setPreviewError('');
    setPreviewLoading(true);
    try {
      const response = await apiFetch(`/patient/reports/${report.report_id}/download`);
      const objectUrl = URL.createObjectURL(await response.blob());
      if (previewRequest.current === requestId) setPreviewUrl(objectUrl);
      else URL.revokeObjectURL(objectUrl);
    } catch (requestError) {
      if (previewRequest.current === requestId) setPreviewError(requestError.message);
    } finally {
      if (previewRequest.current === requestId) setPreviewLoading(false);
    }
  }

  async function downloadReport(report) {
    setError('');
    setNotice('');
    try {
      await downloadFile(`/patient/reports/${report.report_id}/download`, report.name);
      setNotice(`Download started for ${report.name}.`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  if (!dashboard && !loading) {
    return (
      <>
        <PageHeader eyebrow="PATIENT WORKSPACE" title="Your MRI dashboard" description="Your personal imaging overview is unavailable until your account data can be loaded.">
          <button className="portal-button secondary" type="button" onClick={refreshDashboard}><RefreshCw size={15} /> Try again</button>
          <Link className="portal-button primary" to="/patient/upload-mri"><Plus size={16} /> Upload MRI</Link>
        </PageHeader>
        <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Could not load patient dashboard data.</strong> {error || 'The API did not return account data.'}</p></div>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title={displayName ? `Welcome back, ${displayName}` : 'Your MRI dashboard'} description="Your brain MRI uploads, analysis progress, reports and research choices in one place.">
        <button className="portal-button secondary" type="button" onClick={refreshDashboard} disabled={loading}><RefreshCw size={15} className={loading ? 'portal-refresh-spinning' : ''} /> Refresh</button>
        <Link className="portal-button primary" to="/patient/upload-mri"><Plus size={16} /> Upload MRI</Link>
      </PageHeader>
      {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Dashboard data could not be refreshed.</strong> {error} <button type="button" className="portal-inline-action" onClick={refreshDashboard}>Try again</button></p></div>}
      {notice && <div className="portal-notice info portal-dashboard-toast" role="status"><CheckCircle2 size={17} /><p>{notice}</p><button className="portal-icon-button" type="button" onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
      {loading && !dashboard ? <DashboardSkeleton /> : (
        <>
          <div className="portal-metric-grid portal-dashboard-metrics">
            <MetricCard label="Total MRI uploads" value={dashboard?.total_uploads ?? 0} note="Saved to your account" icon={FileImage} />
            <MetricCard label="Completed analyses" value={dashboard?.completed_analyses ?? 0} note="Model predictions available" icon={Activity} tone="teal" />
            <MetricCard label="Available reports" value={dashboard?.saved_reports ?? 0} note="Generated PDF reports" icon={FileText} tone="violet" />
            <MetricCard label="Research-approved records" value={dashboard?.consent_summary?.approved ?? 0} note="Consented and de-identified" icon={ShieldCheck} tone="amber" />
          </div>

          <Panel title="Recent MRI uploads" description="The latest five matching your selected processing status." className="portal-dashboard-panel" action={
            <div className="portal-dashboard-filter" role="group" aria-label="Filter MRI uploads">
              {[['all', 'All uploads'], ['completed', 'Completed'], ['processing', 'Processing'], ['failed', 'Failed']].map(([value, label]) => (
                <button key={value} type="button" className={uploadFilter === value ? 'selected' : ''} aria-pressed={uploadFilter === value} onClick={() => setUploadFilter(value)}>{label}</button>
              ))}
            </div>
          }>
            {loading ? <DashboardListSkeleton rows={3} /> : recentUploads.length ? (
              <div className="portal-dashboard-upload-list">
                {recentUploads.map((upload) => (
                  <article className="portal-dashboard-upload-row" key={upload.analysis_id}>
                    <Link className="portal-dashboard-upload" to={`/patient/analysis-results/${upload.analysis_id}`}>
                      <AuthenticatedImage src={upload.image_url} alt={`MRI thumbnail for ${upload.file_name}`} className="portal-dashboard-thumbnail" />
                      <span className="portal-dashboard-record-main">
                        <strong title={upload.file_name}>{upload.file_name}</strong>
                        <small><CalendarDays size={13} /> {formatDashboardDate(upload.created_at)}</small>
                        <small className="portal-dashboard-analysis-id">Analysis ID: {upload.analysis_id}</small>
                      </span>
                      <span className={`portal-dashboard-status ${upload.status || 'processing'}`}><span />{formatAnalysisStatus(upload.status)}</span>
                      <ChevronRight className="portal-dashboard-record-chevron" size={17} />
                    </Link>
                    <details className="portal-dashboard-upload-actions">
                      <summary aria-label={`Actions for ${upload.file_name}`} title="More actions">
                        <MoreVertical size={18} />
                      </summary>
                      <div className="portal-upload-action-menu" role="menu">
                        <Link role="menuitem" to={`/patient/analysis-results/${upload.analysis_id}`}>
                          <Eye size={15} /> View Details
                        </Link>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => deleteUpload(upload)}
                          disabled={upload.status === 'processing'}
                          title={upload.status === 'processing' ? 'Available after processing completes' : undefined}
                        >
                          <Trash2 size={15} /> Delete Record
                        </button>
                      </div>
                    </details>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState icon={FileImage} title={uploadFilter === 'all' ? 'No MRI uploads yet' : `No ${formatAnalysisStatus(uploadFilter).toLowerCase()} uploads`} description={uploadFilter === 'all' ? 'Your private MRI uploads and processing status will appear here.' : 'Try another status filter, or upload a new MRI.'} action={<Link className="portal-button primary" to="/patient/upload-mri"><Upload size={15} /> Upload MRI</Link>} />
            )}
          </Panel>

          <div className="portal-dashboard-columns">
            <Panel title="Recent AI analyses" description="Predictions returned by the four-class model. Confidence is not disease probability." className="portal-dashboard-panel">
              {loading ? <DashboardListSkeleton rows={3} /> : recentAnalyses.length ? (
                <div className="portal-dashboard-analysis-list">
                  {recentAnalyses.map((analysis) => (
                    <article className="portal-dashboard-analysis" key={analysis.analysis_id}>
                      <span className="portal-dashboard-analysis-icon"><Brain size={18} /></span>
                      <span className="portal-dashboard-record-main">
                        <strong>{predictionLabel(analysis.predicted_class)}</strong>
                        <small>{analysis.file_name} · {formatDashboardDate(analysis.created_at)}</small>
                        <small>Model confidence: {Number(analysis.confidence).toFixed(2)}%</small>
                      </span>
                      <Link className="portal-button secondary" to={`/patient/analysis-results/${analysis.analysis_id}`}>View results <ArrowRight size={14} /></Link>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={Brain} title="No completed analyses" description="When an MRI prediction completes, its category and model confidence will appear here." action={<Link className="portal-text-link" to="/patient/analysis-history">View analysis history <ArrowRight size={15} /></Link>} />
              )}
            </Panel>

            <Panel title="Latest analysis summary" description="Most recent completed model prediction." className="portal-dashboard-panel portal-latest-summary">
              {loading ? <DashboardCardSkeleton /> : latest ? (
                <>
                  <div className="portal-latest-summary-heading"><span><Brain size={22} /></span><div><small>MODEL PREDICTION · NOT A DIAGNOSIS</small><h3>{predictionLabel(latest.predicted_class)}</h3></div></div>
                  <div className="portal-latest-summary-stats"><div><span>Model confidence</span><strong>{Number(latest.confidence).toFixed(2)}%</strong></div><div><span>Analysis date</span><strong>{formatDashboardDate(latest.created_at)}</strong></div></div>
                  <p className="portal-dashboard-footnote">The confidence score is the model's score for its selected class, not the chance of disease. A radiologist must review the complete MRI.</p>
                  <Link className="portal-button primary portal-full-button" to={`/patient/analysis-results/${latest.analysis_id}`}>View detailed results <ArrowRight size={15} /></Link>
                </>
              ) : (
                <EmptyState icon={Activity} title="No completed analysis yet" description="Your latest completed prediction will appear here when available." action={<Link className="portal-text-link" to="/patient/upload-mri">Start an MRI analysis <ArrowRight size={15} /></Link>} />
              )}
            </Panel>
          </div>

          <div className="portal-dashboard-columns">
            <Panel title="Recent reports" description="Latest three PDF reports linked to your analysis IDs." className="portal-dashboard-panel">
              {loading ? <DashboardListSkeleton rows={2} /> : recentReports.length ? (
                <>
                  <div className="portal-dashboard-report-list">
                    {recentReports.map((report) => (
                      <article className="portal-dashboard-report" key={report.report_id}>
                        <span className="portal-dashboard-report-icon"><FileText size={18} /></span>
                        <span className="portal-dashboard-record-main">
                          <strong title={report.name}>{report.name}</strong>
                          <small>Generated {formatDashboardDate(report.created_at)}</small>
                          <small>Analysis ID: {report.analysis_id}</small>
                        </span>
                        <button className="portal-icon-button" type="button" aria-label={`Preview ${report.name}`} title="Preview PDF" onClick={() => toggleReportPreview(report)} disabled={previewLoading}><Search size={16} /></button>
                        <button className="portal-icon-button" type="button" aria-label={`Download ${report.name}`} title="Download PDF" onClick={() => downloadReport(report)}><Download size={16} /></button>
                        <Link className="portal-icon-button" to={`/patient/analysis-results/${report.analysis_id}`} aria-label="Open analysis results" title="Open results"><ArrowRight size={16} /></Link>
                      </article>
                    ))}
                  </div>
                  {previewReport && <div className="portal-dashboard-preview">
                    <div className="portal-dashboard-preview-heading"><strong>{previewReport.name}</strong><button className="portal-icon-button" type="button" onClick={() => { previewRequest.current += 1; setPreviewReport(null); setPreviewUrl(''); setPreviewError(''); setPreviewLoading(false); }} aria-label="Close PDF preview"><X size={16} /></button></div>
                    {previewLoading ? <DashboardCardSkeleton /> : previewError ? <p className="portal-form-error" role="alert">{previewError}</p> : previewUrl && <iframe title={`Preview of ${previewReport.name}`} src={previewUrl} />}
                  </div>}
                </>
              ) : (
                <EmptyState icon={FileText} title="No reports generated yet" description="A report appears here after an analysis report is generated." action={<Link className="portal-text-link" to="/patient/analysis-history">Open analysis history <ArrowRight size={15} /></Link>} />
              )}
            </Panel>

            <Panel title="Research consent overview" description="Permission is specific to each analysis and defaults to NO." className="portal-dashboard-panel">
              {loading ? <DashboardCardSkeleton /> : (
                <>
                  <div className="portal-consent-count-grid">
                    <div className="approved"><CheckCircle2 size={17} /><span><strong>{dashboard?.consent_summary?.approved ?? 0}</strong><small>Approved for research</small></span></div>
                    <div className="not-approved"><LockKeyhole size={17} /><span><strong>{dashboard?.consent_summary?.not_approved ?? 0}</strong><small>Not approved</small></span></div>
                    <div className="withdrawn"><X size={17} /><span><strong>{dashboard?.consent_summary?.withdrawn ?? 0}</strong><small>Withdrawn</small></span></div>
                  </div>
                  {(dashboard?.consent_summary?.waiting_for_deidentification ?? 0) > 0 && <p className="portal-dashboard-footnote">{dashboard.consent_summary.waiting_for_deidentification} consented record(s) are not research-approved until de-identification is verified.</p>}
                  <Link className="portal-button secondary portal-full-button" to="/patient/research-consent">Manage per-analysis consent <ChevronRight size={15} /></Link>
                </>
              )}
            </Panel>
          </div>

          <div className="portal-dashboard-columns">
            <Panel title="Storage and activity" description="Actual uploaded-file count and processing states for your account." className="portal-dashboard-panel">
              {loading ? <DashboardCardSkeleton /> : (
                <>
                  <div className="portal-storage-heading"><HardDrive size={19} /><div><strong>{dashboard?.storage_summary?.total_files ?? 0} files</strong><small>{formatDashboardBytes(dashboard?.storage_summary?.total_bytes ?? 0)} stored</small></div></div>
                  <div className="portal-storage-status-list">
                    {[
                      ['completed', 'Completed', dashboard?.storage_summary?.completed ?? 0],
                      ['processing', 'Processing', dashboard?.storage_summary?.processing ?? 0],
                      ['failed', 'Failed', dashboard?.storage_summary?.failed ?? 0],
                    ].map(([status, label, count]) => {
                      const total = dashboard?.storage_summary?.total_files || 0;
                      const width = total ? `${Math.min(100, count / total * 100)}%` : '0%';
                      return <div className="portal-storage-status" key={status}><div><span className={`portal-dashboard-status-dot ${status}`} /><span>{label}</span><strong>{count}</strong></div><span className="portal-storage-track"><span className={status} style={{ width }} /></span></div>;
                    })}
                  </div>
                </>
              )}
            </Panel>
            <Panel title="Quick actions" description="Shortcuts to your patient portal tools." className="portal-dashboard-panel">
              <div className="portal-dashboard-quick-actions">
                <Link to="/patient/upload-mri"><Upload size={17} /><span><strong>Upload MRI</strong><small>Start a new analysis</small></span><ChevronRight size={15} /></Link>
                <Link to="/patient/image-analysis"><Brain size={17} /><span><strong>Image analysis</strong><small>Review the analysis workflow</small></span><ChevronRight size={15} /></Link>
                <Link to="/patient/analysis-history"><FileClock size={17} /><span><strong>Analysis history</strong><small>Find previous predictions</small></span><ChevronRight size={15} /></Link>
                <Link to="/patient/previous-reports"><FileText size={17} /><span><strong>Previous reports</strong><small>Preview and download PDFs</small></span><ChevronRight size={15} /></Link>
                <Link to="/patient/profile"><UserRound size={17} /><span><strong>Profile</strong><small>Update your details</small></span><ChevronRight size={15} /></Link>
                <Link to="/patient/settings"><Settings size={17} /><span><strong>Settings</strong><small>Manage privacy and security</small></span><ChevronRight size={15} /></Link>
              </div>
            </Panel>
          </div>
          <PrivacyNotice text="Your dashboard is loaded from authenticated patient records. Predictions are educational model output, not a medical diagnosis. Research records remain excluded until consent and de-identification checks pass." />
        </>
      )}
    </>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <div className="portal-metric-grid portal-dashboard-metrics">
        {[1, 2, 3, 4].map((item) => <div className="portal-dashboard-skeleton-card" key={item}><span /><strong /><small /></div>)}
      </div>
      <div className="portal-dashboard-skeleton-grid">
        <DashboardListSkeleton rows={4} />
        <DashboardListSkeleton rows={4} />
        <DashboardListSkeleton rows={3} />
        <DashboardListSkeleton rows={3} />
      </div>
    </>
  );
}

function DashboardListSkeleton({ rows = 3 }) {
  return <div className="portal-dashboard-list-skeleton" aria-label="Loading records">{Array.from({ length: rows }, (_, index) => <span key={index}><i /><b /><em /></span>)}</div>;
}

function DashboardCardSkeleton() {
  return <div className="portal-dashboard-card-skeleton" aria-label="Loading dashboard data"><span /><span /><span /></div>;
}

function formatDashboardDate(value) {
  if (!value) return 'Date not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date not recorded' : date.toLocaleString();
}

function formatDashboardBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** unitIndex)).toFixed(unitIndex ? 1 : 0)} ${units[unitIndex]}`;
}

function formatAnalysisStatus(status) {
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  if (status === 'processing') return 'Processing';
  return 'Pending';
}

function UploadMRIPage() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const progressTimer = useRef(null);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    window.clearInterval(progressTimer.current);
  }, [previewUrl]);

  function clearFile() {
    window.clearInterval(progressTimer.current);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl('');
    setProgress(0);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  }

  function acceptFile(chosen) {
    setError('');
    if (!chosen) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(chosen.type)) {
      setError('Choose a JPG, PNG, or WebP image for this browser preview. DICOM files are not supported in this demo.');
      return;
    }
    if (chosen.size > 20 * 1024 * 1024) {
      setError('Choose an image smaller than 20 MB.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    window.clearInterval(progressTimer.current);
    setFile(chosen);
    setPreviewUrl(URL.createObjectURL(chosen));
    setProgress(0);
    let value = 0;
    progressTimer.current = window.setInterval(() => {
      value = Math.min(value + 20, 100);
      setProgress(value);
      if (value >= 100) window.clearInterval(progressTimer.current);
    }, 90);
  }

  function onDrop(event) {
    event.preventDefault();
    setDragging(false);
    acceptFile(event.dataTransfer.files?.[0]);
  }

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Upload a brain MRI" description="Select an image to preview the planned workflow. No file is sent, saved, or analyzed." />
      <div className="portal-notice warning"><AlertCircle size={18} /><p><strong>Please do not use real or identifiable medical images.</strong> This prototype has no secure storage or upload service. Only use non-sensitive sample images for the local preview.</p></div>
      <div className="portal-upload-grid">
        <Panel title="Select an image" description="Browser-only preview · JPG, PNG, or WebP · Up to 20 MB">
          <div className={`portal-dropzone ${dragging ? 'is-dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
            {previewUrl ? <img className="portal-upload-preview" src={previewUrl} alt="Local browser preview of selected image" /> : <><span className="portal-upload-icon"><Upload size={23} /></span><h3>Drag an image here</h3><p>or browse for a non-sensitive sample image</p></>}
            <button type="button" className="portal-button primary" onClick={() => inputRef.current?.click()}><FileImage size={16} /> Choose image</button>
            <input ref={inputRef} className="portal-visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => acceptFile(event.target.files?.[0])} aria-label="Select an image to preview" />
          </div>
          {error && <p className="portal-form-error" role="alert">{error}</p>}
          {file && <div className="portal-file-row"><span><FileImage size={19} /></span><div><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · local preview only</small></div><button type="button" className="portal-icon-button" aria-label="Remove selected file" onClick={clearFile}><X size={17} /></button></div>}
          {file && <div className="portal-progress"><div className="portal-progress-heading"><span>Local demo progress</span><strong>{progress}%</strong></div><div className="portal-progress-track"><span style={{ width: `${progress}%` }} /></div><small>This visual progress is simulated in your browser. No upload or analysis is taking place.</small></div>}
        </Panel>
        <Panel title="Analysis workflow" description="Planned steps — not yet connected">
          <div className="portal-workflow-list">
            {[['01', 'Local image preview', 'Browser-only · no transfer'], ['02', 'Secure image processing', 'Not connected'], ['03', 'Brain MRI analysis', 'No model connected'], ['04', 'Results and report', 'Not available']].map(([number, title, detail], index) => <div className="portal-workflow-step" key={number}><span className={index === 0 && file ? 'done' : ''}>{index === 0 && file ? <Check size={14} /> : number}</span><div><strong>{title}</strong><small>{detail}</small></div></div>)}
          </div>
        </Panel>
      </div>
      <div className="portal-action-row"><Link className="portal-button secondary" to="/patient/analysis-results">View results placeholder <ArrowRight size={15} /></Link></div>
    </>
  );
}

function ImageAnalysisPage() {
  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Image analysis" description="Review the status and interpretation areas for your brain MRI analysis." />
      <div className="portal-notice info"><Info size={18} /><p><strong>No analysis has been run.</strong> This frontend does not contain a connected model or clinical interpretation service.</p></div>
      <div className="portal-dashboard-grid">
        <Panel title="Analysis status" description="No analysis job is available for this demo account.">
          <div className="portal-status-card"><span className="portal-status-icon"><Clock3 size={20} /></span><div><DemoLabel>NOT STARTED</DemoLabel><h3>Waiting for a connected analysis service</h3><p>When implemented, processing state and next steps will be shown here.</p></div></div>
          <Link className="portal-button primary" to="/patient/upload-mri"><Upload size={16} /> Go to MRI upload</Link>
        </Panel>
        <Panel title="Planned analysis details" description="Brain MRI is the initial project focus.">
          <InfoRows rows={[['Imaging category', 'Brain MRI'], ['Analysis output', 'Not available'], ['Model version', 'Not connected'], ['Last updated', 'No analysis date']]} />
        </Panel>
      </div>
    </>
  );
}

function MRIViewer({ image }) {
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dimensions, setDimensions] = useState(null);
  const dragStart = useRef({ x: 0, y: 0 });

  function resetView() {
    setZoom(1);
    setPosition({ x: 0, y: 0 });
  }

  function handlePointerDown(event) {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);

    dragStart.current = {
      x: event.clientX - position.x,
      y: event.clientY - position.y
    };
  }

  function handlePointerMove(event) {
    if (!dragging) return;

    setPosition({
      x: event.clientX - dragStart.current.x,
      y: event.clientY - dragStart.current.y
    });
  }

  function handlePointerUp() {
    setDragging(false);
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          gap: "10px",
          alignItems: "center",
          marginBottom: "12px",
          flexWrap: "wrap"
        }}
      >
        <button
          type="button"
          className="portal-button secondary"
          onClick={() => setZoom((current) => Math.min(current + 0.25, 3))}
          aria-label="Zoom in on MRI image"
        >
          <ZoomIn size={16} /> Zoom in
        </button>

        <button
          type="button"
          className="portal-button secondary"
          onClick={() => setZoom((current) => Math.max(current - 0.25, 1))}
          aria-label="Zoom out on MRI image"
        >
          <ZoomOut size={16} /> Zoom out
        </button>

        <button
          type="button"
          className="portal-button secondary"
          onClick={resetView}
          aria-label="Reset MRI image view"
        >
          <RotateCcw size={16} /> Reset
        </button>

        <span style={{ fontSize: "13px", color: "#64748b" }}>
          {Math.round(zoom * 100)}% zoom
        </span>
      </div>

      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label="Interactive uploaded image viewer. Drag to pan."
        style={{
          height: "380px",
          width: "100%",
          overflow: "hidden",
          background: "#080d18",
          borderRadius: "12px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: dragging ? "grabbing" : "grab",
          touchAction: "none"
        }}
      >
        <img
          src={image}
          alt="Uploaded image classified by the model; image findings are not interpreted"
          draggable={false}
          onLoad={(event) => setDimensions({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          })}
          style={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`,
            transformOrigin: "center",
            userSelect: "none",
            pointerEvents: "none"
          }}
        />
      </div>

      <p style={{
        fontSize: "12px",
        color: "#64748b",
        marginTop: "10px"
      }}>
        Tip: Zoom in to inspect the image. Drag it to move around.
      </p>
      {dimensions && (
        <dl className="portal-image-metadata">
          <div><dt>File dimensions</dt><dd>{dimensions.width} × {dimensions.height} pixels</dd></div>
          <div><dt>Shape</dt><dd>{dimensions.width === dimensions.height ? "Square" : dimensions.width > dimensions.height ? "Landscape" : "Portrait"} image</dd></div>
          <div><dt>Image quality</dt><dd>Not assessed by this model</dd></div>
          <div><dt>Scan orientation</dt><dd>Not available from this image</dd></div>
        </dl>
      )}
    </div>
  );
}

function BrainAnatomyGuide() {
  const anatomy = [
    {
      name: "Cerebrum",
      subtitle: "The largest part of the brain",
      description:
        "The cerebrum is responsible for thinking, memory, learning, emotions, interpreting senses and controlling voluntary movements.",
      example:
        "When you speak, read, remember something or move your hand, the cerebrum is involved."
    },
    {
      name: "Cerebellum",
      subtitle: "The coordination centre",
      description:
        "The cerebellum is located towards the back of the brain. It helps coordinate movement, posture and balance.",
      example:
        "It helps you walk steadily, maintain balance and perform coordinated movements."
    },
    {
      name: "Brainstem",
      subtitle: "The connection between brain and body",
      description:
        "The brainstem connects the brain to the spinal cord and helps regulate essential functions such as breathing and heart rate.",
      example:
        "It helps control automatic activities that continue even when you are asleep."
    },
    {
      name: "Ventricles",
      subtitle: "Fluid-filled spaces inside the brain",
      description:
        "Ventricles are interconnected spaces containing cerebrospinal fluid (CSF), which cushions and protects the brain.",
      example:
        "Think of CSF as a protective fluid surrounding and cushioning the brain."
    },
    {
      name: "Corpus Callosum",
      subtitle: "The communication bridge",
      description:
        "The corpus callosum is a bundle of nerve fibres connecting the left and right halves of the brain.",
      example:
        "It helps both sides of the brain exchange information."
    }
  ];

  return (
    <Panel
      title="Brain Anatomy Guide"
      description="Learn about important brain structures in simple language."
    >
      <div className="portal-anatomy-grid">
        {anatomy.map((part, index) => (
          <article className="portal-anatomy-card" key={part.name}>
            <h3>{index + 1}. {part.name}</h3>
            <p className="portal-anatomy-subtitle">{part.subtitle}</p>
            <p>{part.description}</p>
            <div className="portal-anatomy-example">
              <strong>In everyday terms</strong>
              <p>{part.example}</p>
            </div>
          </article>
        ))}
      </div>
      <p className="portal-report-footnote">
        Educational anatomy reference only. These structures are not
        individually identified or segmented in the uploaded MRI image.
      </p>
    </Panel>
  );
}

const diseaseEducation = {
  glioma: {
    name: "Glioma",
    summary: "A glioma is a group of tumors that begin in glial cells, which support and protect nerve cells in the brain or spinal cord. The model's label alone does not confirm that a tumor is present.",
    sections: [
      ["Types and classification", "Gliomas include astrocytomas, oligodendrogliomas, ependymomas and other less common types. Specialists classify them using the tumor's microscopic appearance and molecular test results. WHO CNS grades range from 1 to 4 for applicable tumor types; the meaning of a grade depends on the exact type and integrated diagnosis."],
      ["Possible causes and risk factors", "For most people, the cause is not known. Prior exposure to high-dose ionizing radiation and certain rare inherited conditions can increase risk. A risk factor does not mean someone will develop a tumor, and many people with glioma have no known risk factor."],
      ["Common symptoms", "Symptoms vary with the tumor's size, growth and actual location. They can include new or worsening headaches, seizures, nausea, changes in vision, speech, strength, balance, memory or behavior. These symptoms can also have many other causes."],
      ["Possible complications", "Depending on the confirmed tumor and its course, complications may include seizures, swelling or pressure in the skull, changes in movement, speech or thinking, and effects from treatment. These are possibilities, not findings about this image."],
      ["How it develops", "Glioma cells arise from or resemble support cells in the nervous system and may grow into nearby brain tissue. Different tumor types have distinct genetic changes and growth patterns; a four-category image classifier cannot identify these."],
      ["How doctors investigate it", "Evaluation may include a full MRI study (sometimes with contrast), neurological examination, review of symptoms and prior scans, and—when appropriate—biopsy or surgery with microscopic and molecular testing. A radiologist and specialist interpret these together."],
      ["General treatment approaches", "Depending on the confirmed type and situation, care may include observation with repeat imaging, surgery, radiation therapy, chemotherapy or selected targeted treatments. A specialist team chooses among options; this report does not recommend an individual treatment."],
      ["Outlook and considerations", "Outlook differs widely by tumor type, WHO grade, molecular markers, age, health, location and response to treatment. A classifier cannot estimate an individual prognosis."],
    ],
    references: ["ninds", "nci"],
  },
  meningioma: {
    name: "Meningioma",
    summary: "A meningioma begins in the meninges—the layers that cover and protect the brain and spinal cord. Although many grow slowly, behavior varies, and this model category is not a confirmed diagnosis.",
    sections: [
      ["Types and classification", "Meningiomas are grouped by their microscopic features. WHO CNS grades 1, 2 and 3 describe progressively different patterns and expected behavior. Grade is established by specialist tissue examination, not by this image classifier."],
      ["Possible causes and risk factors", "The cause is often unknown. Risk can be associated with increasing age, prior radiation to the head and certain inherited conditions such as neurofibromatosis type 2. Most people with a risk factor will not necessarily develop a meningioma."],
      ["Common symptoms", "Many cause no symptoms and are found during imaging for another reason. If a growth presses on nearby structures, symptoms may include headaches, seizures, changes in vision, hearing, smell, memory, strength or balance. Symptoms depend on actual location and are not inferred here."],
      ["Possible complications", "A growing meningioma may press on nearby brain, nerves or blood vessels. Symptoms and treatment-related effects vary; none of these complications is identified by the current prediction."],
      ["How it develops", "Meningioma cells arise from cells in the protective membranes around the brain and spinal cord. Some remain small for years; others grow or affect nearby structures. The model does not measure growth or pressure."],
      ["How doctors investigate it", "A clinician may review symptoms and perform a neurological examination. MRI, sometimes with contrast, helps assess a suspected lesion. Observation over time, additional imaging or tissue analysis may be needed to confirm its type and grade."],
      ["General treatment approaches", "Depending on confirmed findings, options may include active monitoring with repeat scans, surgery or radiation therapy. The choice depends on growth, symptoms, location, grade and the person's overall health."],
      ["Outlook and considerations", "Outlook depends on confirmed grade, location, growth, ability to treat safely and other health factors. A model category cannot establish any of these or predict an individual's outcome."],
    ],
    references: ["ninds", "mayo"],
  },
  pituitary: {
    name: "Pituitary-region tumor",
    summary: "The pituitary is a small gland at the base of the brain that makes hormones—chemical messengers that help regulate body functions. The model's “pituitary” category does not confirm a pituitary tumor.",
    sections: [
      ["Types and classification", "Pituitary tumors may be described by whether they make excess hormones (functioning or non-functioning), the hormone involved and their measured size. Clinicians commonly distinguish microadenomas under 10 mm from macroadenomas 10 mm or larger using imaging. These labels require clinical and imaging evidence; there is no general cancer stage inferred by this model."],
      ["Possible causes and risk factors", "The cause is usually unknown. Some rare inherited syndromes, including multiple endocrine neoplasia type 1, can increase risk. Most cases are not explained by an inherited or preventable cause."],
      ["Common symptoms", "Symptoms depend on hormone activity and whether a confirmed growth presses on nearby structures. Possible effects include changes in menstrual periods, fertility, sexual function, energy, weight or hormone levels; larger lesions can affect peripheral vision or cause headaches. These symptoms have many possible causes."],
      ["Possible complications", "Depending on its type and effects, a pituitary tumor can disrupt hormone balance or press on nearby structures, including nerves involved in vision. The current model does not evaluate hormone levels, size or pressure."],
      ["How it develops", "Pituitary cells may multiply and form a growth. Some produce hormones and others do not. Growth rate, hormone activity and proximity to the optic nerves vary; none can be determined from the four-class output."],
      ["How doctors investigate it", "Assessment can include hormone blood or urine tests, a dedicated pituitary MRI, visual-field testing and specialist review. Tissue testing is used in selected cases. A clinician decides which tests are appropriate."],
      ["General treatment approaches", "Depending on confirmed type and effects, options can include monitoring, clinician-prescribed hormone-related medicines, surgery (often through the nose for selected tumors) or radiation. Treatment is individualized by an endocrinology/neurosurgery team."],
      ["Outlook and considerations", "Outlook depends on the tumor type, hormone effects, size, growth, vision and response to treatment. A four-class prediction cannot determine size, hormonal activity or prognosis."],
    ],
    references: ["niddk", "ninds"],
  },
  notumor: {
    name: "No Tumor category",
    summary: "The model assigned this image to its “No Tumor” category. This is a model classification—not proof that the MRI is normal, that there is no disease, or that a radiologist has cleared the scan.",
    sections: [
      ["What this category means", "The classifier selected its No Tumor class rather than Glioma, Meningioma or Pituitary. It may still miss abnormalities, and it only assesses patterns represented in its training and validation data."],
      ["Types, causes and risk factors", "No disease type or cause is assigned by this category. It does not evaluate all brain conditions, and it cannot determine a person's risk factors."],
      ["Symptoms and possible complications", "Symptoms should be assessed on their own merits even when a model predicts No Tumor. Many symptoms have causes unrelated to tumors; the model cannot explain symptoms or rule out disease."],
      ["How doctors investigate concerns", "A qualified clinician or radiologist reviews the complete MRI sequences together with the reason for the scan, symptoms and medical history. They may request additional sequences, comparison scans or other tests when clinically appropriate."],
      ["General care and outlook", "This model output does not call for or rule out treatment and cannot provide a prognosis. Follow the advice of the clinician responsible for the scan."],
    ],
    references: ["ninds", "nci"],
  },
};

const medicalReferences = {
  ninds: {
    label: "National Institute of Neurological Disorders and Stroke (NINDS): Brain and spinal cord tumors",
    url: "https://www.ninds.nih.gov/health-information/disorders/brain-and-spinal-cord-tumors",
  },
  nci: {
    label: "National Cancer Institute (NCI): Adult Central Nervous System Tumors Treatment (PDQ)",
    url: "https://www.cancer.gov/types/brain/hp/adult-brain-treatment-pdq",
  },
  niddk: {
    label: "National Institute of Diabetes and Digestive and Kidney Diseases (NIDDK): Pituitary tumors",
    url: "https://www.niddk.nih.gov/health-information/endocrine-diseases/pituitary-tumors",
  },
  mayo: {
    label: "Mayo Clinic: Meningioma",
    url: "https://www.mayoclinic.org/diseases-conditions/meningioma/symptoms-causes/syc-20355643",
  },
};

function normalizePrediction(value) {
  const normalized = String(value || "").toLowerCase().replace(/[\s_-]/g, "");
  if (normalized === "glioma" || normalized === "meningioma" || normalized === "pituitary") return normalized;
  if (normalized === "notumor") return normalized;
  return null;
}

function predictionLabel(value) {
  const key = normalizePrediction(value);
  return key ? diseaseEducation[key]?.name || String(value) : String(value || "Prediction pending");
}

function AskMedVision({ disease }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");

  function answerQuestion(event) {
    event.preventDefault();
    const text = question.trim().toLowerCase();
    if (!text) {
      setError("Enter a question to get an educational response.");
      return;
    }

    setError("");
    const isNoTumor = disease.name === diseaseEducation.notumor.name;
    if (/grade|stage|who|classif/.test(text)) {
      setAnswer(isNoTumor
        ? "This prediction does not establish a tumor, grade or stage. If a clinician identifies an abnormality, its type and any applicable WHO grade require the appropriate imaging and, for many tumors, tissue and molecular evidence. Cancer stage is a separate system and is not generated by this classifier."
        : "This classifier predicts only one of four categories. It does not determine tumor type, WHO grade or cancer stage. Grade or stage, when applicable, requires additional clinical evidence such as specialist imaging review and often tissue or molecular testing.");
    } else if (/treat|surgery|radiation|chemo|medicine|medication|monitor/.test(text)) {
      setAnswer("Treatment depends on a confirmed diagnosis, detailed imaging, symptoms, test results and the person's health. General options can include monitoring, surgery, radiation, chemotherapy or condition-specific medicines when appropriate. This educational assistant cannot recommend a treatment or medication for an individual.");
    } else if (/symptom|headache|seizure|vision|pain/.test(text)) {
      setAnswer(`Symptoms vary by condition and can have many causes. ${disease.sections.find(([title]) => title === "Common symptoms")?.[1] || "A model category cannot explain symptoms."} Discuss new, worsening or concerning symptoms with a qualified healthcare professional.`);
    } else if (/confidence|prediction|result|diagnos/.test(text)) {
      setAnswer(`The model's predicted category is ${disease.name}. Its confidence is a model score for choosing among its four categories; it is not the chance of having a disease and does not confirm a diagnosis. A qualified radiologist should interpret the complete MRI with clinical context.`);
    } else if (/cause|risk/.test(text)) {
      const causes = disease.sections.find(([title]) => title === "Possible causes and risk factors");
      setAnswer(causes?.[1] || "This category does not identify a disease or its risk factors.");
    } else if (/what is|mean|explain|termin|glossary|brain|pituitary|glioma|meningioma|tumou?r/.test(text)) {
      setAnswer(disease.summary);
    } else {
      setAnswer("I can explain the predicted category, confidence, symptoms, causes and risk factors, grading and staging, or general treatment approaches. I cannot interpret the image, diagnose, assess personal risk, or recommend care. For personalized questions, contact your clinician.");
    }
    setQuestion("");
  }

  return (
    <Panel title="Ask MedVision" description="Ask about this report or the general education above.">
      <div className="portal-assistant-note"><MessageCircle size={17} /><span>Curated educational responses for this report. This prototype does not connect to a generative medical AI or replace a clinician.</span></div>
      <form className="portal-assistant-form" onSubmit={answerQuestion}>
        <label className="portal-visually-hidden" htmlFor="medvision-question">Ask a question about this report</label>
        <input id="medvision-question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="e.g. What does this prediction mean?" />
        <button className="portal-button primary" type="submit"><Send size={15} /> Ask</button>
      </form>
      {error && <p className="portal-form-error" role="alert">{error}</p>}
      {answer && <div className="portal-assistant-answer" aria-live="polite"><strong>Educational response</strong><p>{answer}</p></div>}
      <p className="portal-report-footnote">For urgent or worsening symptoms, seek professional medical care rather than relying on this tool.</p>
    </Panel>
  );
}

function AnalysisResultsPage() {
  const { analysisId } = useParams();
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [imageState, setImageState] = useState({ analysisId: '', url: '', error: '' });
  const [downloadError, setDownloadError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const queryKey = analysisId || 'latest';
  const [loadedFor, setLoadedFor] = useState('');

  useEffect(() => {
    let active = true;
    async function loadAnalysis() {
      try {
        let selectedId = analysisId;
        if (!selectedId) {
          const history = await apiRequest("/patient/analyses?limit=1");
          selectedId = history.items[0]?.analysis_id;
        }
        if (!selectedId) {
          if (active) {
            setAnalysis(null);
            setError('');
            setLoadedFor(queryKey);
          }
          return;
        }
        const detail = await apiRequest(`/patient/analyses/${selectedId}`);
        if (active) {
          setAnalysis(detail);
          setError('');
          setLoadedFor(queryKey);
        }
      } catch (requestError) {
        if (active) {
          setError(requestError.message);
          setLoadedFor(queryKey);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadAnalysis();
    return () => { active = false; };
  }, [analysisId, queryKey]);

  useEffect(() => {
    let objectUrl = "";
    let active = true;
    if (!analysis?.image_url) return undefined;
    apiFetch(analysis.image_url)
      .then((response) => response.blob())
      .then((blob) => {
        if (active) {
          objectUrl = URL.createObjectURL(blob);
          setImageState({ analysisId: analysis.analysis_id, url: objectUrl, error: '' });
        }
      })
      .catch((requestError) => {
        if (active) setImageState({ analysisId: analysis.analysis_id, url: '', error: requestError.message });
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [analysis?.image_url, analysis?.analysis_id]);

  const pageLoading = loading || loadedFor !== queryKey;
  const imageSource = imageState.analysisId === analysis?.analysis_id ? imageState.url : '';
  const imageError = imageState.analysisId === analysis?.analysis_id ? imageState.error : '';

  async function handleReportDownload() {
    setDownloadError("");
    try {
      let reportId = analysis.report_id;
      if (!reportId) {
        const created = await apiRequest(`/patient/analyses/${analysis.analysis_id}/report`, { method: 'POST' });
        reportId = created.report_id;
        setAnalysis((current) => ({ ...current, report_id: reportId }));
      }
      await downloadFile(`/patient/reports/${reportId}/download`, `MedVision-${analysis.analysis_id}.pdf`);
    } catch (requestError) {
      setDownloadError(requestError.message);
    }
  }

  async function retryAnalysis() {
    setRetrying(true);
    setError('');
    try {
      await apiRequest(`/patient/analyses/${analysis.analysis_id}/retry`, { method: 'POST' });
      setAnalysis(await apiRequest(`/patient/analyses/${analysis.analysis_id}`));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setRetrying(false);
    }
  }

  const diseaseKey = normalizePrediction(analysis?.predicted_class);
  const disease = diseaseKey ? diseaseEducation[diseaseKey] : null;
  const confidence = Number(analysis?.confidence);
  const validConfidence = analysis?.confidence !== null && analysis?.confidence !== undefined && Number.isFinite(confidence) && confidence >= 0 && confidence <= 100;

  if (pageLoading) {
    return (
      <>
        <PageHeader eyebrow="PATIENT WORKSPACE" title="Analysis results" description="Loading your patient-owned analysis report." />
        <p className="portal-loading-note">Loading report and image…</p>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader eyebrow="PATIENT WORKSPACE" title="Analysis results" description="The report could not be loaded from your patient account." />
        <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Unable to load analysis.</strong> {error}</p></div>
        <Link className="portal-button secondary" to="/patient/analysis-history"><FileClock size={16} /> Back to analysis history</Link>
      </>
    );
  }

  if (!analysis) {
    return (
      <>
        <PageHeader eyebrow="PATIENT WORKSPACE" title="Analysis results" description="Run an analysis to see its prediction and educational report." />
        <Panel title="No analysis available" description="The results page uses the latest prediction saved by the existing analysis flow.">
          <Link className="portal-button primary" to="/patient/upload-mri"><Upload size={16} /> Upload and analyze MRI</Link>
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Your MRI Analysis Report" description="A clear explanation of the model prediction, what it can and cannot tell you, and useful next steps.">
        <div className="portal-report-actions">
          <button className="portal-button primary report-print-button" type="button" onClick={handleReportDownload}><Download size={16} /> {analysis.report_id ? 'Download PDF' : 'Generate PDF report'}</button>
          <button className="portal-button secondary report-print-button" type="button" onClick={() => window.print()}><FileText size={16} /> Print report</button>
        </div>
      </PageHeader>
      {downloadError && <p className="portal-form-error" role="alert">{downloadError}</p>}
      <nav className="portal-report-tabs" aria-label="Report sections">
        <a href="#report-prediction">Prediction</a><a href="#report-education">Learn about this category</a><a href="#report-image">Image analysis</a><a href="#report-grade">Grade & stage</a><a href="#report-ask">Ask MedVision</a>
      </nav>
      <div className="portal-notice warning portal-report-disclaimer">
        <ShieldCheck size={18} />
        <p><strong>Research prototype—not a diagnosis.</strong> This MobileNetV2 model classifies an uploaded image into one of four categories. Its prediction and confidence score do not confirm or rule out a disease. A qualified radiologist must interpret the complete MRI and clinical history.</p>
      </div>
      <section id="report-prediction" className="portal-report-section">
        <div className="portal-result-grid">
          <Panel title="AI category prediction" description="Output from the existing four-class MobileNetV2 model.">
            {disease ? (
              <>
                <div className="portal-prediction-heading"><span className="portal-report-icon"><Brain size={21} /></span><div><span className="portal-report-kicker">MODEL PREDICTION · NOT A DIAGNOSIS</span><h2>{disease.name}</h2></div></div>
                <p className="portal-prediction-explainer">{disease.summary}</p>
                <div className="portal-confidence-row"><span>Model confidence</span><strong>{validConfidence ? `${confidence.toFixed(2)}%` : "Not provided"}</strong></div>
                {validConfidence && <div className="portal-confidence-track" role="img" aria-label={`Model confidence ${confidence.toFixed(2)} percent`}><span style={{ width: `${confidence}%` }} /></div>}
                <p className="portal-report-footnote">Confidence is the model's relative score for its selected class, not the chance that you have a disease. It is not a measure of diagnostic certainty.</p>
                {analysis.disclaimer && <p className="portal-report-footnote">{analysis.disclaimer}</p>}
              </>
            ) : analysis.status !== "completed" ? (
              <>
                <div className="portal-notice info"><Clock3 size={18} /><p><strong>Prediction {analysis.status || "pending"}.</strong> No diagnosis or category is available until the model returns a valid result.</p></div>
                {analysis.status === 'failed' && <button className="portal-button secondary" type="button" onClick={retryAnalysis} disabled={retrying}>{retrying ? 'Retrying…' : 'Retry prediction'}</button>}
              </>
            ) : (
              <div className="portal-notice warning"><AlertCircle size={18} /><p><strong>Unrecognized model category.</strong> The raw result is “{String(analysis.predicted_class || "not provided")}”. No disease-specific explanation is shown for an unsupported category.</p></div>
            )}
          </Panel>
          <Panel title="Report details" description="Information received from the current analysis flow.">
            <dl className="portal-image-metadata portal-report-details">
              <div><dt>Model</dt><dd>MobileNetV2 · four classes</dd></div>
              <div><dt>Category returned</dt><dd>{String(analysis.predicted_class || "Not provided")}</dd></div>
              <div><dt>Analysis time</dt><dd>{analysis.created_at ? new Date(analysis.created_at).toLocaleString() : "Not recorded"}</dd></div>
              <div><dt>Image file</dt><dd>{String(analysis.file_name || "Not recorded")}</dd></div>
              <div><dt>Analysis status</dt><dd>{String(analysis.status || "Not available")}</dd></div>
              <div><dt>Image localization</dt><dd>Not supported by this classifier</dd></div>
              <div><dt>Segmentation / overlay</dt><dd>No segmentation model output available</dd></div>
            </dl>
          </Panel>
        </div>
      </section>
      <div className="portal-result-grid">
        <Panel title="Uploaded image" description={String(analysis.file_name || "Image preview")}>
          {imageSource ? <MRIViewer image={imageSource} /> : imageError ? <div className="portal-notice warning"><AlertCircle size={18} /><p>Image could not be loaded: {imageError}</p></div> : <p className="portal-loading-note">Loading your secure image preview…</p>}
          {analysis.image_details && <p className="portal-report-footnote">File dimensions: {analysis.image_details.width} × {analysis.image_details.height} pixels. Image quality and anatomical scan orientation are not assessed by this model.</p>}
        </Panel>
        <Panel title="What the image analysis can tell you" description="Only distinguish model output from future, separately integrated analysis.">
          <div className="portal-findings-list">
            <p><CheckCircle2 size={17} /><span><strong>Available now:</strong> one predicted class and its model confidence.</span></p>
            <p><Info size={17} /><span><strong>Not available:</strong> tumor size, exact location, segmentation, image quality, MRI sequence or anatomical orientation.</span></p>
            <p><Microscope size={17} /><span><strong>Future integration points:</strong> separately validated localization, segmentation and image-quality models would need to provide their own outputs before findings or overlays could be displayed.</span></p>
          </div>
        </Panel>
      </div>
      {disease && (
        <>
          <section id="report-education" className="portal-report-section">
            <Panel title={`Learn about ${disease.name}`} description="General medical education—not a finding about this particular image or person.">
              <div className="portal-disease-sections">
                {disease.sections.map(([title, text]) => <details className="portal-disease-detail" key={title} open><summary>{title}</summary><p>{text}</p></details>)}
              </div>
            </Panel>
          </section>
          <BrainAnatomyGuide />
        </>
      )}
      <section id="report-image" className="portal-report-section">
        <Panel title="Image-analysis status" description="Measurements and highlighted areas are shown only when supported by real model output.">
          <div className="portal-notice info"><Info size={18} /><p><strong>No image-specific medical findings are available.</strong> The current classifier does not identify anatomy, lesion boundaries, image quality or orientation. No regions are highlighted in this report.</p></div>
        </Panel>
      </section>
      <section id="report-grade" className="portal-report-section">
        <Panel title="Tumor grade and cancer stage" description="These are clinical classifications and cannot be inferred from this four-class prediction.">
          <div className="portal-grade-grid">
            <article><span>GRADE</span><h3>Not established</h3><p>Where applicable, WHO CNS grade describes features of a confirmed tumor type. It generally requires specialist assessment and often tissue and molecular testing. The current model output does not include that evidence.</p></article>
            <article><span>STAGE</span><h3>Not established</h3><p>Cancer stage describes extent of disease for cancers that use a staging system. The model does not determine whether cancer is present or how far it has spread. Additional clinical investigations are required.</p></article>
          </div>
          <p className="portal-report-footnote">No grade or stage has been provided in the current API response. Never use the category or confidence score as a substitute.</p>
        </Panel>
      </section>
      <Panel title="Research consent for this analysis" description="Permission is stored separately for this MRI and its associated report.">
        <div className="portal-consent-summary"><span className="portal-consent-icon"><LockKeyhole size={20} /></span><div><DemoLabel>{analysis.consent?.consent ? 'YES · CURRENTLY CONSENTED' : 'NO · PRIVATE BY DEFAULT'}</DemoLabel><h3>{analysis.consent?.consent ? 'Research use currently allowed' : 'Research use not allowed'}</h3><p>Only current, explicit consent and a verified de-identification review can make any record eligible for researcher access.</p></div></div>
        <Link className="portal-button secondary" to={`/patient/research-consent?analysisId=${analysis.analysis_id}`}>Manage this analysis permission <ChevronRight size={16} /></Link>
      </Panel>
      <Panel title="Medical terms in plain English" description="A quick guide to common words in this report.">
        <div className="portal-glossary-grid">
          <p><strong>Classifier</strong><span>A computer model that sorts an input into one of its learned categories.</span></p>
          <p><strong>Confidence score</strong><span>The model's score for its selected category—not a personal probability or a diagnosis.</span></p>
          <p><strong>Radiologist</strong><span>A medical doctor trained to interpret X-rays, MRI and other medical images.</span></p>
          <p><strong>Biopsy</strong><span>A small tissue sample examined in a laboratory to help identify a disease.</span></p>
          <p><strong>WHO CNS grade</strong><span>A classification of certain confirmed central nervous system tumor types based on clinical and laboratory evidence.</span></p>
          <p><strong>Segmentation</strong><span>Computer marking of the boundary of a structure on an image; no such output is available here.</span></p>
        </div>
      </Panel>
      {disease && <section id="report-ask" className="portal-report-section"><AskMedVision disease={disease} /></section>}
      <Panel title="Follow-up and care" description="General next steps—not a personalized medical plan.">
        <div className="portal-follow-up">
          <Stethoscope size={20} />
          <div><strong>Review the complete scan with your healthcare professional.</strong><p>Share the original MRI and radiology report with the clinician who requested the scan. They can explain the findings in context and decide whether further imaging, specialist review or other tests are appropriate.</p></div>
        </div>
        <p className="portal-report-footnote">Treatment decisions depend on a confirmed diagnosis, full imaging, tests, symptoms and the person's overall health. This page does not prescribe medicine or provide a personalized treatment plan.</p>
      </Panel>
      <Panel title="Medical references" description="Trusted sources for general education; not substitutes for advice from your clinician.">
        <ul className="portal-reference-list">{(disease?.references || ["ninds", "nci"]).map((reference) => <li key={reference}><a href={medicalReferences[reference].url} target="_blank" rel="noreferrer">{medicalReferences[reference].label}</a></li>)}</ul>
      </Panel>
      <div className="portal-report-footer"><ShieldCheck size={17} /><p><strong>Medical disclaimer</strong><br />MedVision is an educational research prototype. AI output may be wrong and is not a diagnosis, screening clearance, or treatment recommendation. It does not replace professional medical advice, diagnosis or care. Do not delay care because of a model result. Seek urgent medical help for a medical emergency.</p></div>
    </>
  );
}


function AnalysisHistoryPage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [order, setOrder] = useState('newest');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadedFilter, setLoadedFilter] = useState('');
  const filterKey = new URLSearchParams({
    q: query.trim(),
    category,
    dateFrom,
    dateTo,
    order,
  }).toString();

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ order, limit: '100' });
    if (query.trim()) params.set('q', query.trim());
    if (category !== 'all') params.set('category', category);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    apiRequest(`/patient/analyses?${params}`)
      .then((response) => {
        if (active) {
          setItems(response.items);
          setError('');
          setLoadedFilter(filterKey);
        }
      })
      .catch((requestError) => {
        if (active) {
          setItems([]);
          setError(requestError.message);
          setLoadedFilter(filterKey);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [query, category, dateFrom, dateTo, order, filterKey]);

  const filtersLoading = loading || loadedFilter !== filterKey;

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Analysis history" description="Review and search analyses belonging to your patient account." >
        <Link className="portal-button primary" to="/patient/upload-mri"><Upload size={15} /> Analyze another MRI</Link>
      </PageHeader>
      <Panel title="Your MRI analyses" description="Use the analysis ID search, category, date range and sort controls.">
        <div className="portal-filter-row portal-history-filters">
          <label className="portal-search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search analysis ID" /></label>
          <label className="portal-select-field"><Filter size={16} /><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">All predictions</option><option value="glioma">Glioma</option><option value="meningioma">Meningioma</option><option value="pituitary">Pituitary</option><option value="notumor">No Tumor</option></select></label>
          <label className="portal-date-filter">From<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} /></label>
          <label className="portal-date-filter">To<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} /></label>
          <label className="portal-select-field"><SlidersHorizontal size={16} /><select value={order} onChange={(event) => setOrder(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
        </div>
        {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>History could not be loaded.</strong> {error}</p></div>}
        {filtersLoading ? <p className="portal-loading-note">Loading your analyses…</p> : items.length ? (
          <div className="portal-history-list">{items.map((item) => <HistoryAnalysisCard analysis={item} key={item.analysis_id} />)}</div>
        ) : !error ? (
          <EmptyState icon={Search} title={query || category !== 'all' || dateFrom || dateTo ? 'No matching analyses' : 'No analysis history yet'} description="Completed and failed analyses for your account will appear here." action={<Link className="portal-text-link" to="/patient/upload-mri">Upload an MRI <ArrowRight size={15} /></Link>} />
        ) : null}
      </Panel>
    </>
  );
}

function HistoryAnalysisCard({ analysis }) {
  const [error, setError] = useState('');
  async function handleDownload() {
    setError('');
    try {
      await downloadFile(`/patient/reports/${analysis.report_id}/download`, `MedVision-${analysis.analysis_id}.pdf`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }
  return (
    <article className="portal-history-card">
      <AuthenticatedImage src={analysis.image_url} alt="MRI thumbnail" className="portal-history-thumbnail" />
      <div className="portal-history-main">
        <strong>{predictionLabel(analysis.predicted_class)}</strong>
        <span>Analysis ID: <code>{analysis.analysis_id}</code></span>
        <small>{new Date(analysis.created_at).toLocaleString()} · {analysis.file_name} · {analysis.status}</small>
        {analysis.confidence !== null && <small>Model confidence {Number(analysis.confidence).toFixed(2)}% · not a disease probability</small>}
        {error && <span className="portal-form-error" role="alert">{error}</span>}
      </div>
      <div className="portal-history-actions">
        <Link className="portal-button secondary" to={`/patient/analysis-results/${analysis.analysis_id}`}>Open results</Link>
        {analysis.report_id && <button className="portal-button secondary" type="button" onClick={handleDownload}><Download size={15} /> PDF</button>}
      </div>
    </article>
  );
}

function PreviousReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState('newest');
  const [preview, setPreview] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/patient/reports')
      .then((response) => {
        if (active) setReports(response.items);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function openPreview(report) {
    if (preview?.report_id === report.report_id) {
      setPreview(null);
      setPreviewUrl('');
      return;
    }
    setError('');
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    try {
      const response = await apiFetch(`/patient/reports/${report.report_id}/download`);
      setPreviewUrl(URL.createObjectURL(await response.blob()));
      setPreview(report);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function deleteReport(report) {
    if (!window.confirm(`Delete the saved PDF “${report.name}”? The MRI analysis will remain in your history.`)) return;
    try {
      await apiRequest(`/patient/reports/${report.report_id}`, { method: 'DELETE' });
      setReports((current) => current.filter((item) => item.report_id !== report.report_id));
      if (preview?.report_id === report.report_id) {
        setPreview(null);
        setPreviewUrl('');
      }
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  const sortedReports = [...reports].sort((a, b) => {
    const direction = sort === 'newest' ? -1 : 1;
    return direction * (new Date(a.created_at) - new Date(b.created_at));
  });

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Previous reports" description="Preview, download, organize or remove saved reports linked to your MRI analyses." />
      <Panel title="Your saved PDF reports" description="Deleting a PDF does not delete its MRI image, analysis or consent history.">
        <label className="portal-sort-control">Sort reports<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
        {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p>{error}</p></div>}
        {loading ? <p className="portal-loading-note">Loading your reports…</p> : sortedReports.length ? (
          <div className="portal-report-list">{sortedReports.map((report) => <article className="portal-report-row" key={report.report_id}>
            <span className="portal-report-icon"><FileText size={20} /></span>
            <div className="portal-report-row-main"><strong>{report.name}</strong><small>Analysis ID: {report.analysis_id}</small><small>Created {new Date(report.created_at).toLocaleString()}</small></div>
            <div className="portal-report-row-actions"><button type="button" className="portal-button secondary" onClick={() => openPreview(report)}>{preview?.report_id === report.report_id ? 'Close preview' : 'Preview'}</button><button type="button" className="portal-button secondary" onClick={() => downloadFile(`/patient/reports/${report.report_id}/download`, report.name).catch((downloadError) => setError(downloadError.message))}><Download size={15} /> Download</button><button type="button" className="portal-button danger" onClick={() => deleteReport(report)} aria-label={`Delete ${report.name}`}><X size={15} /> Delete</button><Link className="portal-text-link" to={`/patient/analysis-results/${report.analysis_id}`}>Open analysis <ArrowRight size={14} /></Link></div>
          </article>)}</div>
        ) : !error ? <EmptyState icon={FileText} title="No reports saved yet" description="Reports are created from completed analysis results and will be listed here." action={<Link className="portal-text-link" to="/patient/analysis-history">View analysis history <ArrowRight size={15} /></Link>} /> : null}
        {previewUrl && preview && <section className="portal-pdf-preview" aria-label={`PDF preview: ${preview.name}`}><div><strong>{preview.name}</strong><button className="portal-icon-button" type="button" onClick={() => { setPreview(null); setPreviewUrl(''); }} aria-label="Close PDF preview"><X size={17} /></button></div><iframe title={`Preview of ${preview.name}`} src={previewUrl} /></section>}
      </Panel>
    </>
  );
}

function ConsentPage() {
  const [searchParams] = useSearchParams();
  const focusedAnalysis = searchParams.get('analysisId');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [workingId, setWorkingId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loadedRefresh, setLoadedRefresh] = useState(-1);
  const consentsLoading = loading || loadedRefresh !== refresh;

  useEffect(() => {
    let active = true;
    apiRequest('/patient/consents')
      .then((response) => {
        if (active) {
          setItems(response.items);
          setError('');
          setLoadedRefresh(refresh);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
          setLoadedRefresh(refresh);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refresh]);

  async function setConsent(item, consent) {
    const action = consent ? 'allow this analysis and its report to be used for research' : 'withdraw research permission for this analysis';
    if (!window.confirm(`Do you want to ${action}? Your medical record will not be deleted.`)) return;
    setWorkingId(item.analysis_id);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(`/patient/analyses/${item.analysis_id}/consent`, {
        method: 'PUT',
        body: JSON.stringify({ consent }),
      });
      setNotice(consent
        ? result.research_sync_status === 'pending_review'
          ? 'Your permission is recorded. A separate research copy is staged privately and will remain unavailable to researchers until de-identification review is verified.'
          : result.research_sync_status === 'waiting_for_analysis'
            ? 'Your permission is recorded. The research copy will be staged after analysis completes.'
            : 'Your voluntary permission has been recorded.'
        : 'Research permission was withdrawn. Research access is blocked; your original MRI and report remain in your private account.');
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorkingId('');
    }
  }

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title="Research & consent" description="Manage optional medical research permission independently for each MRI and its associated report." />
      <div className="portal-notice info"><LockKeyhole size={18} /><p><strong>Consent is optional and defaults to NO.</strong> Your choice does not affect care. If you agree, a separate research image and AI summary are staged privately; researchers cannot access them until a trusted review verifies the image contains no identifying information. Your original MRI, filename, and patient PDF remain private and unchanged. Consent can be withdrawn at any time.</p></div>
      {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Consent could not be updated.</strong> {error}</p></div>}
      {notice && <div className="portal-notice info" role="status"><CheckCircle2 size={18} /><p>{notice}</p></div>}
      <Panel title="Your per-analysis permissions" description="YES permits the MRI image, AI prediction/report summary, and image dimensions to be considered for research after de-identification review. NO keeps the record private.">
        {consentsLoading ? <p className="portal-loading-note">Loading consent history…</p> : items.length ? (
          <div className="portal-consent-history">{items.map((item) => <article className={`portal-consent-record ${focusedAnalysis === item.analysis_id ? 'focused' : ''}`} key={item.analysis_id}>
            <div className="portal-consent-record-header"><div><strong>{predictionLabel(item.predicted_class || 'Analysis')}</strong><small>Analysis ID: <code>{item.analysis_id}</code></small><small>Updated {item.updated_at ? new Date(item.updated_at).toLocaleString() : new Date(item.consent_timestamp).toLocaleString()} · consent version {item.consent_version}</small>{item.consent_date && <small>Permission given {new Date(item.consent_date).toLocaleString()}</small>}{item.withdrawal_date && <small>Permission withdrawn {new Date(item.withdrawal_date).toLocaleString()}</small>}<small>Research access: {item.research_sync_status === 'approved' ? 'Approved after de-identification review' : item.research_sync_status === 'pending_review' ? 'Private staging · awaiting de-identification review' : item.research_sync_status === 'waiting_for_analysis' ? 'Waiting for analysis to complete' : item.research_sync_status === 'withdrawn' ? 'Blocked after withdrawal' : item.research_sync_status === 'not_consented' ? 'Not shared' : item.research_sync_status || 'Not staged'}</small></div><span className={item.consent && item.status === 'active' ? 'portal-consent-pill active' : 'portal-consent-pill'}>{item.consent && item.status === 'active' ? 'YES · ACTIVE' : item.status === 'withdrawn' ? 'WITHDRAWN' : 'NO · PRIVATE'}</span></div>
            <p>Allow this MRI image, its de-identified AI prediction/report summary, and basic image dimensions to be considered for medical research? Patient identity and the original patient PDF are never shared.</p>
            <div className="portal-consent-record-actions">{item.consent && item.status === 'active' ? <button className="portal-button secondary" type="button" disabled={workingId === item.analysis_id} onClick={() => setConsent(item, false)}>{workingId === item.analysis_id ? 'Saving…' : 'Withdraw permission'}</button> : <button className="portal-button primary" type="button" disabled={workingId === item.analysis_id} onClick={() => setConsent(item, true)}>{workingId === item.analysis_id ? 'Saving…' : 'Yes, I voluntarily consent'}</button>}<Link className="portal-text-link" to={`/patient/analysis-results/${item.analysis_id}`}>View analysis <ArrowRight size={14} /></Link></div>
            {item.history?.length > 0 && <details className="portal-consent-audit"><summary>Consent history</summary><ul>{item.history.map((entry, index) => <li key={`${entry.created_at}-${index}`}>{entry.event.replace('research_consent.', '')} · {new Date(entry.created_at).toLocaleString()}</li>)}</ul></details>}
          </article>)}</div>
        ) : <EmptyState icon={HeartHandshake} title="No analysis consent records yet" description="Each MRI upload creates its own private-by-default consent record. You can manage it here after analysis." action={<Link className="portal-text-link" to="/patient/upload-mri">Upload an MRI <ArrowRight size={15} /></Link>} />}
      </Panel>
      <Panel title="How privacy is enforced" description="Research access is controlled by backend consent and verification checks.">
        <div className="portal-privacy-grid"><div><ShieldCheck size={19} /><strong>Voluntary, specific choice</strong><p>Each MRI has its own consent date, version, withdrawal status, and permitted data categories.</p></div><div><UserRound size={19} /><strong>Verified de-identification</strong><p>Metadata is stripped during image re-encoding; possible identifying text in image pixels must still be reviewed before access.</p></div><div><LockKeyhole size={19} /><strong>Withdrawal blocks access</strong><p>Research case, image, and report access are removed immediately. Your original patient record remains available.</p></div></div>
      </Panel>
    </>
  );
}

function InfoRows({ rows }) {
  return <dl className="portal-info-rows">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function ResearcherDashboard() {
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="Research overview" description="A focused workspace for consented, de-identified imaging research." />
      <div className="portal-notice info"><ShieldCheck size={18} /><p><strong>Dataset access is not connected.</strong> No patient cases, images, or consent records are available in this frontend demo.</p></div>
      <div className="portal-metric-grid">
        <MetricCard label="Approved cases" note="Dataset not connected" icon={ShieldCheck} />
        <MetricCard label="Available MRI studies" note="No research data" icon={Brain} tone="teal" />
        <MetricCard label="Saved cases" note="No cases saved" icon={Bookmark} tone="violet" />
        <MetricCard label="Research activity" note="No analytics data" icon={BarChart3} tone="amber" />
      </div>
      <div className="portal-dashboard-grid">
        <Panel title="Approved dataset" description="Only consented, de-identified records may appear here." action={<Link className="portal-text-link" to="/researcher/approved-dataset">View dataset <ArrowRight size={15} /></Link>}>
          <EmptyState icon={ShieldCheck} title="No approved cases available" description="The research dataset is not connected. No case records are being shown." />
        </Panel>
        <Panel title="Research activity" description="Analytics will appear when an authorized dataset is connected.">
          <div className="portal-chart-empty"><div className="portal-chart-grid"><span /><span /><span /><span /></div><div className="portal-chart-center"><BarChart3 size={25} /><strong>No dataset connected</strong><small>No research activity to visualize</small></div></div>
        </Panel>
      </div>
      <PrivacyNotice text="This workspace must never display patient names, contact details, addresses, or other identifying information." />
    </>
  );
}

function ResearchOverviewPage() {
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="Research overview" description="Understand dataset readiness, access scope, and the current research workflow." />
      <div className="portal-notice info"><Microscope size={18} /><p><strong>Research environment preview.</strong> All activity and dataset metrics are empty until authorized data is connected.</p></div>
      <div className="portal-dashboard-grid">
        <Panel title="Workspace readiness" description="Current integration status">
          <InfoRows rows={[['Imaging focus', 'Brain MRI'], ['Dataset connection', 'Not connected'], ['Consent verification', 'Backend not implemented'], ['De-identification pipeline', 'Not implemented'], ['Model outputs', 'Unavailable']]} />
        </Panel>
        <Panel title="Access principles" description="Expected controls for all research workflows">
          <div className="portal-principle-list"><p><ShieldCheck size={17} /><span>Cases require explicit research consent.</span></p><p><UserRound size={17} /><span>Research records must be de-identified.</span></p><p><LockKeyhole size={17} /><span>Server-side authorization must enforce access.</span></p></div>
        </Panel>
      </div>
      <Link className="portal-button secondary" to="/researcher/approved-dataset">Review dataset access <ArrowRight size={15} /></Link>
    </>
  );
}

function ApprovedDatasetPage() {
  const [dataset, setDataset] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/researcher/approved-dataset')
      .then((response) => {
        if (active) {
          setDataset(response);
          setError('');
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="Approved research dataset" description="Only records currently consented and explicitly marked as de-identified by the backend can appear here." />
      <div className="portal-notice info"><LockKeyhole size={18} /><p><strong>Server-enforced eligibility.</strong> The backend filters by active consent, de-identification status, and research eligibility. This portal receives no patient names, contact details, MRI images, or direct identifiers.</p></div>
      {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Dataset access denied or unavailable.</strong> {error}</p></div>}
      <div className="portal-metric-grid compact"><MetricCard label="Available cases" value={dataset?.count ?? '—'} note={loading ? 'Checking eligibility' : 'Currently eligible records'} icon={ShieldCheck} /><MetricCard label="Research scope" value="Brain MRI" note="Initial project focus" icon={Brain} tone="teal" /><MetricCard label="Access status" value={error ? 'Unavailable' : loading ? 'Checking' : 'Authorized'} note="Eligibility checked by backend" icon={LockKeyhole} tone="amber" /></div>
      <Panel title="Dataset records" description="Only anonymized case IDs and model summary fields are returned.">
        {loading ? <p className="portal-loading-note">Checking consent and de-identification eligibility…</p> : dataset?.items.length ? (
          <div className="portal-approved-records">{dataset.items.map((item) => <article className="portal-approved-record" key={item.case_id}><span><ShieldCheck size={18} /></span><div><strong>Approved case {item.case_id.slice(0, 10)}</strong><small>Model category: {predictionLabel(item.predicted_class)} · model confidence {Number(item.confidence).toFixed(2)}%</small><small>Analysis date {new Date(item.created_at).toLocaleDateString()}</small></div></article>)}</div>
        ) : !error ? (
          <EmptyState icon={ShieldCheck} title="No eligible records available" description={dataset?.message || "Records appear only after explicit current consent and a verified de-identification process. Patient MRI images remain private."} />
        ) : null}
      </Panel>
    </>
  );
}

function CasePlaceholderCard() {
  return (
    <article className="portal-case-card">
      <div className="portal-case-preview"><PlaceholderVisual label="SAMPLE PREVIEW PLACEHOLDER" /></div>
      <div className="portal-case-body"><div className="portal-case-meta"><DemoLabel>LAYOUT SAMPLE · NOT A RECORD</DemoLabel><span><LockKeyhole size={13} /> Access not connected</span></div><h3>No case data available</h3><p>This card demonstrates the case layout only. No patient record, scan, or finding is included.</p><div className="portal-case-facts"><span><strong>Imaging</strong>Not available</span><span><strong>Findings</strong>Not provided</span><span><strong>Consent</strong>Not verified</span></div><Link className="portal-button secondary" to="/researcher/mri-comparison">Open comparison layout <ArrowRight size={15} /></Link></div>
    </article>
  );
}

function ResearchCaseExplorerPage({ similar = false }) {
  const [query, setQuery] = useState('');
  const [sequence, setSequence] = useState('all');
  const title = similar ? 'Similar case explorer' : 'Research case explorer';
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title={title} description={similar ? 'Explore similarity-based case discovery when authorized MRI data is available.' : 'Filter and browse anonymized case records after consent and access checks.'} />
      <div className="portal-notice warning"><ShieldCheck size={18} /><p><strong>Sample placeholders only.</strong> There are no consented or de-identified research cases connected to this demo.</p></div>
      <Panel title="Find a case" description="Filters are interface examples; no case search is performed.">
        <div className="portal-filter-row"><label className="portal-search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search anonymized case identifiers" /></label><label className="portal-select-field"><SlidersHorizontal size={16} /><select value={sequence} onChange={(event) => setSequence(event.target.value)}><option value="all">All MRI sequences</option><option value="t1">T1-weighted</option><option value="t2">T2-weighted</option><option value="flair">FLAIR</option></select></label><button className="portal-button secondary" type="button" onClick={() => { setQuery(''); setSequence('all'); }}><Filter size={15} /> Reset filters</button></div>
      </Panel>
      <div className="portal-case-grid"><CasePlaceholderCard /></div>
      <div className="portal-inline-note"><LockKeyhole size={16} /><span>Patient names, phone numbers, emails, addresses, and direct identifiers are not part of this researcher interface.</span></div>
    </>
  );
}

function MRIComparisonPage() {
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="MRI image comparison" description="A comparison workspace for authorized, de-identified cases." />
      <div className="portal-notice warning"><Info size={18} /><p><strong>No research images are loaded.</strong> Comparison controls are unavailable until a secure, consent-verified dataset is connected.</p></div>
      <div className="portal-comparison-grid"><Panel title="Image A" description="No case selected"><PlaceholderVisual label="MRI IMAGE A · NOT AVAILABLE" className="comparison" /></Panel><div className="portal-comparison-center"><ArrowDownRight size={20} /><span>Side-by-side<br />comparison</span></div><Panel title="Image B" description="No case selected"><PlaceholderVisual label="MRI IMAGE B · NOT AVAILABLE" className="comparison" /></Panel></div>
      <Panel title="Comparison findings" description="No measurements or clinical observations are available."><EmptyState icon={Activity} title="No comparison data" description="This demo does not compare images or generate clinical findings." /></Panel>
    </>
  );
}

function ResearchAnalyticsPage() {
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="Research analytics" description="Review aggregate research metrics from authorized and de-identified datasets." />
      <div className="portal-notice info"><BarChart3 size={18} /><p><strong>No metrics are generated.</strong> Charts and values will remain empty until authorized research data is available.</p></div>
      <div className="portal-metric-grid"><MetricCard label="Cases in scope" note="No dataset connected" icon={Brain} /><MetricCard label="Analysis coverage" note="No analysis records" icon={Activity} tone="teal" /><MetricCard label="Data completeness" note="Not calculated" icon={CheckCircle2} tone="violet" /></div>
      <Panel title="Research activity" description="No real or sample analytics are displayed."><div className="portal-chart-empty large"><div className="portal-chart-grid"><span /><span /><span /><span /></div><div className="portal-chart-center"><BarChart3 size={26} /><strong>Waiting for authorized research data</strong><small>No synthetic counts or chart values are shown</small></div></div></Panel>
    </>
  );
}

function SavedCasesPage() {
  return (
    <>
      <PageHeader eyebrow="RESEARCH WORKSPACE" title="Saved cases" description="Return to cases you have bookmarked for approved research use." />
      <Panel title="Your saved cases" description="Saved items will be limited to cases you are authorized to access.">
        <EmptyState icon={Bookmark} title="No saved cases" description="There are no cases or account records in this frontend demo." action={<Link className="portal-text-link" to="/researcher/case-explorer">Explore case layout <ArrowRight size={15} /></Link>} />
      </Panel>
      <PrivacyNotice text="Saving a case in a future version must not bypass consent status, de-identification rules, or access permissions." />
    </>
  );
}

function AccountPage({ pageId, role }) {
  const isSettings = pageId === 'settings';
  const [saved, setSaved] = useState(false);
  const [preferences, setPreferences] = useState({ updates: false, accessibility: false });
  if (role === 'patient') return <PatientAccountPage key={pageId} pageId={pageId} />;
  return (
    <>
      <PageHeader eyebrow={role === 'patient' ? 'PATIENT WORKSPACE' : 'RESEARCH WORKSPACE'} title={isSettings ? 'Settings' : 'Profile'} description={isSettings ? 'Manage demo interface preferences.' : 'Review the account details area for this workspace.'} />
      {isSettings ? (
        <Panel title="Interface preferences" description="These settings apply only in this browser session.">
          <div className="portal-settings-list">
            <label><span><strong>Product updates</strong><small>Show interface announcements in this demo.</small></span><input type="checkbox" checked={preferences.updates} onChange={(event) => setPreferences({ ...preferences, updates: event.target.checked })} /></label>
            <label><span><strong>Enhanced accessibility contrast</strong><small>Use stronger contrast for key interface elements.</small></span><input type="checkbox" checked={preferences.accessibility} onChange={(event) => setPreferences({ ...preferences, accessibility: event.target.checked })} /></label>
          </div>
          <p className="portal-inline-note"><Info size={15} /> Preferences are not saved to an account.</p>
        </Panel>
      ) : (
        <Panel title="Profile information" description="No profile data is collected or displayed in this demo.">
          <div className="portal-profile-placeholder"><span><UserRound size={24} /></span><div><DemoLabel>NO ACCOUNT DATA</DemoLabel><h3>{role === 'patient' ? 'Patient profile placeholder' : 'Researcher profile placeholder'}</h3><p>Connect an account service in a future phase to securely manage profile details.</p></div></div>
        </Panel>
      )}
      {!isSettings && <Panel title={role === 'patient' ? 'Your privacy' : 'Research access'} description="Important information about this demo."><div className="portal-inline-note"><ShieldCheck size={16} />{role === 'patient' ? 'Avoid entering personal or health information in this frontend.' : 'Frontend role selection is not authentication and does not authorize access to real data.'}</div></Panel>}
      <button className="portal-button secondary" type="button" onClick={() => setSaved(true)}>{saved ? <><Check size={15} /> Preference noted for this demo</> : <><Settings size={15} /> {isSettings ? 'Save demo preferences' : 'Edit profile placeholder'}</>}</button>
    </>
  );
}

function PatientAccountPage({ pageId }) {
  const isSettings = pageId === 'settings';
  const { patientProfile, profileError, profileLoading, setPatientProfile, logout } = useOutletContext();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [name, setName] = useState(null);
  const [phone, setPhone] = useState(null);
  const [notifications, setNotifications] = useState({ analysis_updates: true, research_updates: false });
  const [passwords, setPasswords] = useState({ current_password: '', new_password: '', confirm: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState('');
  const avatarInputRef = useRef(null);

  useEffect(() => {
    if (!avatarPreviewUrl) return undefined;
    return () => URL.revokeObjectURL(avatarPreviewUrl);
  }, [avatarPreviewUrl]);

  useEffect(() => {
    if (!isSettings) return undefined;
    let active = true;
    apiRequest('/patient/settings')
      .then((response) => {
        if (!active) return;
        setData(response);
        setNotifications(response.notifications);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [isSettings]);

  async function saveProfile(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    const updatedName = name ?? patientProfile?.name ?? '';
    const updatedPhone = phone ?? patientProfile?.phone ?? '';
    try {
      const updated = await apiRequest('/patient/profile', {
        method: 'PUT',
        body: JSON.stringify({ name: updatedName, phone: updatedPhone }),
      });
      setName(updated.name || '');
      setPhone(updated.phone || '');
      setPatientProfile(updated);
      setNotice('Your profile was updated.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  function selectAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPG, PNG, or WEBP profile image smaller than 5 MB.');
      return;
    }
    setAvatarFile(file);
    setAvatarPreviewUrl(URL.createObjectURL(file));
    setError('');
    setNotice('');
  }

  function cancelAvatarSelection() {
    setAvatarFile(null);
    setAvatarPreviewUrl('');
  }

  async function uploadAvatar() {
    if (!avatarFile) return;
    const formData = new FormData();
    formData.append('file', avatarFile);
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const uploaded = await apiRequest('/patient/profile/avatar', { method: 'PUT', body: formData });
      setPatientProfile({
        ...patientProfile,
        avatar_url: `${uploaded.avatar_url}?v=${Date.now()}`,
      });
      setAvatarFile(null);
      setAvatarPreviewUrl('');
      setNotice('Your profile picture was updated.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await apiRequest('/patient/settings', {
        method: 'PUT',
        body: JSON.stringify({ notifications }),
      });
      setData(updated);
      setNotice('Your notification preferences were saved.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (passwords.new_password !== passwords.confirm) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiRequest('/patient/account/password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: passwords.current_password,
          new_password: passwords.new_password,
        }),
      });
      clearAuthSession();
      navigate('/login?role=patient', { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function requestDeletion() {
    if (!window.confirm('Submit an account deletion request? This records a request for review; your MRI analyses will not be deleted by this action.')) return;
    setError('');
    setNotice('');
    try {
      const response = await apiRequest('/patient/account/delete-request', { method: 'POST' });
      setNotice(response.message);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <>
      <PageHeader eyebrow="PATIENT WORKSPACE" title={isSettings ? 'Settings & privacy' : 'Your profile'} description={isSettings ? 'Manage account security, notification preferences, privacy and data requests.' : 'Review and update the patient profile associated with your authenticated account.'} />
      {error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Action could not be completed.</strong> {error}</p></div>}
      {!isSettings && profileError && !error && <div className="portal-notice warning" role="alert"><AlertCircle size={18} /><p><strong>Action could not be completed.</strong> {profileError}</p></div>}
      {notice && <div className="portal-notice info" role="status"><CheckCircle2 size={18} /><p>{notice}</p></div>}
      {(isSettings ? loading : profileLoading) ? <p className="portal-loading-note">Loading your account…</p> : isSettings ? (
        <>
          <Panel title="Notification preferences" description="These preferences are saved to your patient profile.">
            <form onSubmit={saveSettings}>
              <div className="portal-settings-list">
                <label><span><strong>Analysis updates</strong><small>Notifications about your MRI analysis status and reports.</small></span><input type="checkbox" checked={notifications.analysis_updates ?? true} onChange={(event) => setNotifications((current) => ({ ...current, analysis_updates: event.target.checked }))} /></label>
                <label><span><strong>Research updates</strong><small>Information about optional research consent and status.</small></span><input type="checkbox" checked={notifications.research_updates ?? false} onChange={(event) => setNotifications((current) => ({ ...current, research_updates: event.target.checked }))} /></label>
              </div>
              <button className="portal-button primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save notification settings'}</button>
            </form>
          </Panel>
          <Panel title="Account security" description="Change your password using your current password. Other active sessions are invalidated.">
            <form className="portal-account-form" onSubmit={changePassword}>
              <label>Current password<input type="password" autoComplete="current-password" minLength={8} required value={passwords.current_password} onChange={(event) => setPasswords((current) => ({ ...current, current_password: event.target.value }))} /></label>
              <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={passwords.new_password} onChange={(event) => setPasswords((current) => ({ ...current, new_password: event.target.value }))} /></label>
              <label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={passwords.confirm} onChange={(event) => setPasswords((current) => ({ ...current, confirm: event.target.value }))} /></label>
              <button className="portal-button secondary" type="submit" disabled={saving}>Change password</button>
            </form>
          </Panel>
          <Panel title="Privacy and your data" description="Research permission is managed individually for each analysis.">
            <div className="portal-settings-actions">
              <Link className="portal-button secondary" to="/patient/research-consent"><HeartHandshake size={16} /> Manage research consent</Link>
              <button className="portal-button secondary" type="button" onClick={() => downloadFile('/patient/export', 'medvision-personal-data.json').catch((downloadError) => setError(downloadError.message))}><Download size={16} /> Download my data</button>
              <button className="portal-button danger" type="button" onClick={requestDeletion} disabled={Boolean(data?.account_deletion_requested)}>{data?.account_deletion_requested ? 'Deletion request submitted' : 'Request account deletion'}</button>
            </div>
            <p className="portal-report-footnote">Submitting a deletion request does not automatically erase medical records. Your request is recorded for review and audited.</p>
          </Panel>
          <Panel title="Sign out" description="End this browser session and revoke its API token.">
            <button type="button" className="portal-button secondary" onClick={logout}>Sign out</button>
          </Panel>
        </>
      ) : (
        <Panel title="Patient profile" description="Only information collected for this account is displayed.">
          <form onSubmit={saveProfile}>
            <div className="portal-profile-heading">
              <div className="portal-profile-avatar">
                {avatarPreviewUrl
                  ? <img src={avatarPreviewUrl} alt="Selected profile preview" className="portal-avatar-image" />
                  : patientProfile?.avatar_url
                    ? <AuthenticatedImage src={patientProfile.avatar_url} alt="Patient profile" className="portal-avatar-image" />
                    : <UserRound size={28} />}
              </div>
              <div className="portal-profile-picture-actions">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={selectAvatar}
                  disabled={saving}
                  hidden
                />
                <button className="portal-button secondary" type="button" onClick={() => avatarInputRef.current?.click()} disabled={saving}>Update profile picture</button>
                {avatarFile && (
                  <>
                    <button className="portal-button primary" type="button" onClick={uploadAvatar} disabled={saving}>{saving ? 'Uploading…' : 'Save picture'}</button>
                    <button className="portal-button secondary" type="button" onClick={cancelAvatarSelection} disabled={saving}>Cancel</button>
                  </>
                )}
              </div>
            </div>
            <div className="portal-profile-form-grid">
              <label>Full name<input type="text" minLength={2} maxLength={100} required value={name ?? patientProfile?.name ?? ''} onChange={(event) => setName(event.target.value)} /></label>
              <label>Email address<input type="email" value={patientProfile?.email || ''} readOnly /></label>
              <label>Phone number<input type="tel" maxLength={30} value={phone ?? patientProfile?.phone ?? ''} onChange={(event) => setPhone(event.target.value)} placeholder="Not provided" /></label>
              <label>Account created<input type="text" value={patientProfile?.created_at ? new Date(patientProfile.created_at).toLocaleDateString() : 'Not available'} readOnly /></label>
            </div>
            <button className="portal-button primary" type="submit" disabled={saving || !patientProfile}>{saving ? 'Saving…' : 'Save profile'}</button>
          </form>
          <p className="portal-report-footnote">Your email address is managed by the verified account and cannot be changed here.</p>
        </Panel>
      )}
    </>
  );
}

function PrivacyNotice({ text }) {
  return <div className="portal-privacy-notice"><ShieldCheck size={19} /><span><strong>Privacy-first by design</strong>{text}</span></div>;
}

const pageComponents = {
  patient: {
    dashboard: PatientDashboard,
    'upload-mri': UploadMRIPage,
    'image-analysis': ImageAnalysisPage,
    'analysis-results': AnalysisResultsPage,
    'analysis-history': AnalysisHistoryPage,
    'previous-reports': PreviousReportsPage,
    'research-consent': ConsentPage,
  },
  researcher: {
    dashboard: ResearcherDashboard,
    overview: ResearchOverviewPage,
    'approved-dataset': ApprovedDatasetPage,
    'case-explorer': ResearchCaseExplorerPage,
    'similar-cases': () => <ResearchCaseExplorerPage similar />,
    'mri-comparison': MRIComparisonPage,
    'research-analytics': ResearchAnalyticsPage,
    'saved-cases': SavedCasesPage,
  },
};

export default function PortalPage({ role, pageId }) {
  if (pageId === 'profile' || pageId === 'settings') return <AccountPage pageId={pageId} role={role} />;
  const Page = pageComponents[role]?.[pageId];
  if (!Page) return <PageHeader eyebrow="WORKSPACE" title="Page unavailable" description="Choose a page from the navigation menu." />;
  return <Page />;
}
