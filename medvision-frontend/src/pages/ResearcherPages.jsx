import {
  ArrowDownToLine,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  FileText,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import AuthenticatedImage from '../components/AuthenticatedImage';
import { apiRequest, clearAuthSession, downloadFile } from '../lib/api';

const categories = [
  ['glioma', 'Glioma'],
  ['meningioma', 'Meningioma'],
  ['pituitary', 'Pituitary'],
  ['notumor', 'No Tumor'],
];

function categoryName(value) {
  return categories.find(([key]) => key === value)?.[1] || 'Not available';
}

function formatDate(value) {
  if (!value) return 'Not recorded';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Not recorded' : parsed.toLocaleDateString();
}

function formatConfidence(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}%` : 'Not available';
}

function useResearchData(path) {
  const [result, setResult] = useState({ key: '', data: null, error: '' });
  const [reloadId, setReloadId] = useState(0);
  const requestKey = path ? `${path}::${reloadId}` : '';

  useEffect(() => {
    let active = true;
    if (!path) return () => { active = false; };
    apiRequest(path)
      .then((data) => {
        if (active) setResult({ key: requestKey, data, error: '' });
      })
      .catch((requestError) => {
        if (active) setResult({ key: requestKey, data: null, error: requestError.message });
      });
    return () => { active = false; };
  }, [path, reloadId, requestKey]);

  return {
    data: result.key === requestKey ? result.data : null,
    loading: Boolean(path) && result.key !== requestKey,
    error: result.key === requestKey ? result.error : '',
    reload: () => setReloadId((current) => current + 1),
  };
}

function PageHeader({ title, description, eyebrow = 'RESEARCH WORKSPACE', action }) {
  return (
    <div className="portal-page-header">
      <div>
        <p className="portal-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="portal-page-description">{description}</p>
      </div>
      {action && <div className="portal-page-actions">{action}</div>}
    </div>
  );
}

function Panel({ title, description, action, children }) {
  return (
    <section className="portal-panel">
      {(title || description || action) && (
        <div className="portal-panel-header">
          <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function ErrorNotice({ error }) {
  return error ? <div className="researcher-alert" role="alert">{error}</div> : null;
}

function Loading({ children = 'Loading research data…' }) {
  return <p className="researcher-loading" role="status">{children}</p>;
}

function EmptyState({ title, description, action }) {
  return (
    <div className="portal-empty-state">
      <span className="portal-empty-icon"><ShieldCheck size={22} /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

function Metric({ label, value, note }) {
  return <article className="researcher-metric-card"><span>{label}</span><strong>{value ?? '—'}</strong><small>{note}</small></article>;
}

function BarChart({ items, labelKey, emptyText }) {
  const max = Math.max(1, ...(items || []).map((item) => item.count || 0));
  if (!items?.length) return <p className="researcher-loading">{emptyText}</p>;
  return (
    <div className="researcher-bars">
      {items.map((item) => {
        const label = item[labelKey];
        const value = item.count || 0;
        return (
          <div className="researcher-bar-row" key={label}>
            <span>{labelKey === 'category' ? categoryName(label) : label}</span>
            <div className="researcher-bar-track" role="img" aria-label={`${label}: ${value}`}>
              <div className="researcher-bar-fill" style={{ width: `${(value / max) * 100}%` }} />
            </div>
            <strong>{value}</strong>
          </div>
        );
      })}
    </div>
  );
}

function CaseLink({ item }) {
  return <Link className="portal-text-link" to={`/researcher/cases/${item.case_id}`}>Open case <ArrowRight size={14} /></Link>;
}

function CasesTable({ items, emptyText = 'No research-approved cases match these filters.' }) {
  if (!items?.length) return <EmptyState title="No approved cases found" description={emptyText} />;
  return (
    <div className="researcher-table-wrap">
      <table className="researcher-table">
        <thead>
          <tr>
            <th>Research case ID</th>
            <th>Added</th>
            <th>Category</th>
            <th>Confidence</th>
            <th>Report</th>
            <th>Eligibility</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.case_id}>
              <td><span className="researcher-case-id" title={item.case_id}>{item.case_id.slice(0, 12)}</span></td>
              <td>{formatDate(item.added_at)}</td>
              <td>{categoryName(item.predicted_class)}</td>
              <td>{formatConfidence(item.confidence)}</td>
              <td><span className={`researcher-status-pill ${item.report_available ? '' : 'unavailable'}`}>{item.report_available ? 'Available' : 'Unavailable'}</span></td>
              <td><span className="researcher-status-pill"><CheckCircle2 size={12} /> Eligible</span></td>
              <td><CaseLink item={item} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useDatasetQuery({ q = '', category = '', startDate = '', endDate = '', hasReport = '', page = 1, pageSize = 20 } = {}) {
  const parameters = new URLSearchParams();
  if (q) parameters.set('q', q);
  if (category) parameters.set('category', category);
  if (startDate) parameters.set('start_date', startDate);
  if (endDate) parameters.set('end_date', endDate);
  if (hasReport) parameters.set('has_report', hasReport);
  parameters.set('page', String(page));
  parameters.set('page_size', String(pageSize));
  return useResearchData(`/researcher/dataset?${parameters.toString()}`);
}

export function ResearchDashboardPage() {
  const { data, loading, error, reload } = useResearchData('/researcher/dashboard');
  return (
    <>
      <PageHeader
        title="Research Dashboard"
        description="A current view of cases that meet consent, account, and de-identification requirements."
        action={<button className="portal-button secondary" type="button" onClick={reload}><RefreshCw size={15} /> Refresh</button>}
      />
      {error && <ErrorNotice error={error} />}
      {loading ? <Loading /> : (
        <>
          <div className="researcher-metric-grid">
            <Metric label="Research-approved MRI records" value={error ? '—' : data?.total_approved_records ?? 0} note="Active consent and verified de-identification" />
            <Metric label="Available research cases" value={error ? '—' : data?.available_cases ?? 0} note="Accessible, de-identified MRI images" />
            <Metric label="Tumor categories" value={error ? '—' : data?.category_distribution?.length ?? 0} note="Categories with approved records" />
            <Metric label="Your saved cases" value={error ? '—' : data?.saved_cases ?? 0} note="Cases currently available to you" />
          </div>
          <div className="researcher-card-grid">
            <Panel title="Tumor category distribution" description="Counts from currently eligible research cases.">
              <BarChart items={data?.category_distribution} labelKey="category" emptyText="No approved cases are available for this distribution." />
            </Panel>
            <Panel title="Recently added approved cases" description="Most recently completed and de-identified cases.">
              {data?.recent_cases?.length ? <div className="researcher-activity-list">{data.recent_cases.map((item) => <div className="researcher-activity-item" key={item.case_id}><span><span className="researcher-case-id">{item.case_id.slice(0, 12)}</span> · {categoryName(item.predicted_class)}</span><CaseLink item={item} /></div>)}</div> : error ? <p className="researcher-loading">Approved cases are unavailable because the API request failed.</p> : <EmptyState title="No approved cases" description="No research-approved MRI records are currently available." action={<Link className="portal-text-link" to="/researcher/dataset">Review dataset eligibility <ArrowRight size={14} /></Link>} />}
            </Panel>
            <Panel title="Recently viewed cases" description="Your recent case access history.">
              {data?.recently_viewed_cases?.length ? <div className="researcher-activity-list">{data.recently_viewed_cases.map((item) => <div className="researcher-activity-item" key={item.case_id}><span className="researcher-case-id">{item.case_id.slice(0, 12)}</span><CaseLink item={item} /></div>)}</div> : <p className="researcher-loading">Viewed cases will appear here after you open an eligible record.</p>}
            </Panel>
            <Panel title="Saved cases" description="Your most recently saved cases that remain available.">
              {data?.recent_saved_cases?.length ? <div className="researcher-activity-list">{data.recent_saved_cases.map((item) => <div className="researcher-activity-item" key={item.case_id}><span className="researcher-case-id">{item.case_id.slice(0, 12)}</span><CaseLink item={item} /></div>)}</div> : <p className="researcher-loading">No currently accessible cases are saved.</p>}
              <Link className="portal-text-link" to="/researcher/saved-cases">View all saved cases <ArrowRight size={14} /></Link>
            </Panel>
            <Panel title="Research activity" description="Recent access and case actions recorded for your account.">
              {data?.recent_activity?.length ? <div className="researcher-activity-list">{data.recent_activity.map((item, index) => <div className="researcher-activity-item" key={`${item.case_id}-${item.action}-${index}`}><span>{item.action.replaceAll('_', ' ')} · <span className="researcher-case-id">{item.case_id.slice(0, 12)}</span></span><span>{formatDate(item.created_at)}</span></div>)}</div> : <p className="researcher-loading">Research activity will appear here after you access approved cases.</p>}
            </Panel>
            <Panel title="Dataset distribution" description="Current count of cases by predicted category.">
              <BarChart items={data?.category_distribution} labelKey="category" emptyText="Dataset distribution is unavailable until eligible cases exist." />
              <Link className="portal-text-link" to="/researcher/analytics">Open analytics <ArrowRight size={14} /></Link>
            </Panel>
          </div>
        </>
      )}
      <div className="researcher-notice"><strong>Privacy boundary:</strong> Patient identity fields are never returned by researcher APIs. Case access is rechecked against current consent on every request. {data?.eligibility_notice}</div>
    </>
  );
}

function DatasetFilters({ filters, onChange, onSubmit, onReset }) {
  return (
    <form className="researcher-filter-grid" onSubmit={onSubmit}>
      <label>Anonymous case ID
        <input value={filters.q} maxLength={64} onChange={(event) => onChange('q', event.target.value)} placeholder="Search case ID" />
      </label>
      <label>Tumor category
        <select value={filters.category} onChange={(event) => onChange('category', event.target.value)}>
          <option value="">All categories</option>
          {categories.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <label>Scan date from
        <input type="date" value={filters.startDate} onChange={(event) => onChange('startDate', event.target.value)} />
      </label>
      <label>Scan date to
        <input type="date" value={filters.endDate} onChange={(event) => onChange('endDate', event.target.value)} />
      </label>
      <label>Research report
        <select value={filters.hasReport} onChange={(event) => onChange('hasReport', event.target.value)}>
          <option value="">All</option><option value="true">Available</option><option value="false">Unavailable</option>
        </select>
      </label>
      <div className="researcher-filter-actions">
        <button className="portal-button primary" type="submit"><Filter size={15} /> Apply filters</button>
        <button className="portal-button secondary" type="button" onClick={onReset}>Clear</button>
      </div>
    </form>
  );
}

function DatasetView({ explorer = false }) {
  const [filters, setFilters] = useState({ q: '', category: '', startDate: '', endDate: '', hasReport: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const { data, loading, error } = useDatasetQuery({ ...applied, page });
  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
  }
  function applyFilters(event) {
    event.preventDefault();
    setApplied(filters);
    setPage(1);
  }
  function clearFilters() {
    const empty = { q: '', category: '', startDate: '', endDate: '', hasReport: '' };
    setFilters(empty);
    setApplied(empty);
    setPage(1);
  }

  return (
    <>
      <PageHeader
        title={explorer ? 'MRI Case Explorer' : 'Research Dataset'}
        description={explorer
          ? 'Search and open only currently authorized, de-identified research cases.'
          : 'Browse cases with active patient consent, verified de-identification, and a valid research image. Newly consented cases remain private while awaiting review.'}
        action={explorer ? <Link className="portal-button secondary" to="/researcher/similar-cases"><Search size={15} /> Similar category analysis</Link> : undefined}
      />
      <div className="researcher-notice"><ShieldCheck size={16} /> Results are filtered by the backend. Records with withdrawn consent or incomplete de-identification are excluded immediately. {data?.eligibility_notice}</div>
      <Panel title={explorer ? 'Search approved cases' : 'Filter dataset'}       description="Filter by scan dates only when those dates have been approved for research display. Case IDs are anonymous and searchable.">
        <DatasetFilters filters={filters} onChange={updateFilter} onSubmit={applyFilters} onReset={clearFilters} />
      </Panel>
      <Panel title="Eligible research cases" description={data ? `${data.count} authorized case${data.count === 1 ? '' : 's'} found` : 'Checking current eligibility…'}>
        <ErrorNotice error={error} />
        {loading ? <Loading>Checking current patient consent and research eligibility…</Loading> : error ? null : (
          <>
            <CasesTable
              items={data?.items}
              emptyText={!explorer && data?.count === 0 && !Object.values(applied).some(Boolean)
                ? 'No research-approved MRI records are currently available.'
                : undefined}
            />
            {data?.count > data?.page_size && (
              <div className="researcher-pagination">
                <button className="portal-button secondary" type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button>
                <span>Page {data.page} of {data.total_pages}</span>
                <button className="portal-button secondary" type="button" disabled={page >= data.total_pages} onClick={() => setPage((current) => current + 1)}>Next</button>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

export function ResearchDatasetPage() {
  return <DatasetView />;
}

export function CaseExplorerPage() {
  return <DatasetView explorer />;
}

export function SimilarCasesPage() {
  const [category, setCategory] = useState('');
  const [minWidth, setMinWidth] = useState('');
  const [maxWidth, setMaxWidth] = useState('');
  const [search, setSearch] = useState('');
  const parameters = new URLSearchParams();
  if (search) parameters.set('category', search);
  if (minWidth) parameters.set('min_width', minWidth);
  if (maxWidth) parameters.set('max_width', maxWidth);
  const requestPath = search ? `/researcher/cases/similar?${parameters}` : null;
  const result = useResearchData(requestPath);

  function submit(event) {
    event.preventDefault();
    setSearch(category);
  }

  return (
    <>
      <PageHeader title="Similar Case Analysis" description="Find approved cases sharing a predicted category and optionally filter by recorded image width." />
      <div className="researcher-notice"><strong>Category-based filtering only.</strong> Matching labels or image dimensions do not establish image similarity or medical similarity. This project has no validated image-similarity model.</div>
      <Panel title="Choose available criteria" description="Only real, stored case metadata is used.">
        <form className="researcher-filter-grid" onSubmit={submit}>
          <label>Predicted tumor category
            <select value={category} onChange={(event) => setCategory(event.target.value)} required>
              <option value="">Choose category</option>{categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Minimum image width (pixels)<input type="number" min="1" value={minWidth} onChange={(event) => setMinWidth(event.target.value)} /></label>
          <label>Maximum image width (pixels)<input type="number" min="1" value={maxWidth} onChange={(event) => setMaxWidth(event.target.value)} /></label>
          <div className="researcher-filter-actions"><button className="portal-button primary" type="submit"><Search size={15} /> Find category matches</button></div>
        </form>
      </Panel>
      {requestPath && (
        <Panel title="Matching approved cases" description={result.data?.notice || 'Matching predicted labels are not image similarity.'}>
          <ErrorNotice error={result.error} />
          {result.loading ? <Loading /> : result.error ? null : <CasesTable items={result.data?.items} emptyText="No eligible cases match this category and metadata filter." />}
        </Panel>
      )}
      {!requestPath && <EmptyState title="Choose a category to begin" description="The analysis will only filter approved cases that are currently available to your account." />}
    </>
  );
}

export function CaseDetailPage() {
  const { caseId } = useParams();
  const { data, loading, error, reload } = useResearchData(`/researcher/cases/${encodeURIComponent(caseId || '')}`);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/researcher/saved-cases')
      .then((result) => {
        if (active) setSaved(result.items.some((item) => item.case_id === caseId));
      })
      .catch((requestError) => {
        if (active) setActionError(requestError.message);
      });
    return () => { active = false; };
  }, [caseId]);

  async function toggleSaved() {
    setSaving(true);
    setActionError('');
    try {
      if (saved) {
        await apiRequest(`/researcher/saved-cases/${caseId}`, { method: 'DELETE' });
        setSaved(false);
      } else {
        await apiRequest('/researcher/saved-cases', { method: 'POST', body: JSON.stringify({ case_id: caseId }) });
        setSaved(true);
      }
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function loadReport() {
    setReportLoading(true);
    setReportError('');
    try {
      setReport(await apiRequest(`/researcher/cases/${caseId}/report`));
    } catch (requestError) {
      setReportError(requestError.message);
    } finally {
      setReportLoading(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Research Case"
        description="De-identified analysis details, served only while the case remains eligible."
        action={<button className="portal-button secondary" type="button" disabled={saving || loading || Boolean(error)} onClick={toggleSaved}><Bookmark size={15} /> {saving ? 'Saving…' : saved ? 'Remove saved case' : 'Save case'}</button>}
      />
      <ErrorNotice error={error || actionError} />
      {loading ? <Loading>Verifying current case access…</Loading> : data && (
        <>
          <div className="researcher-notice"><ShieldCheck size={16} /> Patient identity fields, original filenames, and private storage paths are not included.</div>
          <div className="researcher-case-detail-grid">
            <Panel title={`Case ${data.case_id.slice(0, 12)}`} description={`Added ${formatDate(data.added_at)} · ${data.image_type}`}>
              <div className="researcher-case-image-frame"><AuthenticatedImage src={data.image_url} alt={`De-identified MRI for research case ${data.case_id.slice(0, 12)}`} className="researcher-case-preview" /></div>
            </Panel>
            <div>
              <Panel title="Permitted case information" description="Only approved, de-identified fields are shown.">
                <div className="researcher-case-facts">
                  <div className="researcher-case-fact"><small>Predicted category</small><strong>{categoryName(data.predicted_class)}</strong></div>
                  <div className="researcher-case-fact"><small>Model confidence</small><strong>{formatConfidence(data.confidence)}</strong></div>
                  <div className="researcher-case-fact"><small>MRI scan date</small><strong>{formatDate(data.scan_date)}</strong></div>
                  <div className="researcher-case-fact"><small>Research status</small><strong>{data.eligibility_status}</strong></div>
                  {Object.entries(data.scan_information || {}).map(([key, value]) => <div className="researcher-case-fact" key={key}><small>{key.replaceAll('_', ' ')}</small><strong>{value}</strong></div>)}
                </div>
              </Panel>
              <Panel title="Analysis report" description="A de-identified summary generated from the authorized model output.">
                {report ? <div className="researcher-report-summary"><p><strong>{report.category || 'Category unavailable'}</strong> · {formatConfidence(report.confidence)}</p><p>{report.disclaimer}</p><small>Generated {formatDate(report.generated_at)}</small></div> : <><ErrorNotice error={reportError} /><button className="portal-button secondary" type="button" disabled={reportLoading} onClick={loadReport}><FileText size={15} /> {reportLoading ? 'Loading report…' : 'View de-identified report'}</button></>}
              </Panel>
            </div>
          </div>
          <Panel title="Permitted analysis history" description="History available for this approved case.">
            {data.analysis_history?.length ? <div className="researcher-activity-list">{data.analysis_history.map((entry) => <div className="researcher-activity-item" key={entry.generated_at}><span>{categoryName(entry.predicted_class)} · {formatConfidence(entry.confidence)}</span><span>{formatDate(entry.generated_at)}</span></div>)}</div> : <p className="researcher-loading">No analysis history is available.</p>}
          </Panel>
          <button className="portal-button secondary" type="button" onClick={reload}><RefreshCw size={14} /> Recheck case access</button>
        </>
      )}
    </>
  );
}

export function MRIComparisonPage() {
  const { data, loading, error } = useResearchData('/researcher/dataset?page=1&page_size=100');
  const [selected, setSelected] = useState([]);
  const [comparison, setComparison] = useState([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState('');

  function toggleCase(caseId) {
    setSelected((current) => current.includes(caseId)
      ? current.filter((value) => value !== caseId)
      : current.length < 4 ? [...current, caseId] : current);
  }

  async function compare() {
    setCompareLoading(true);
    setCompareError('');
    try {
      const response = await apiRequest('/researcher/cases/compare', {
        method: 'POST',
        body: JSON.stringify({ case_ids: selected }),
      });
      setComparison(response.items);
    } catch (requestError) {
      setCompareError(requestError.message);
      setComparison([]);
    } finally {
      setCompareLoading(false);
    }
  }

  return (
    <>
      <PageHeader title="MRI Comparison" description="Select two to four currently approved cases for a read-only, research-oriented side-by-side review." />
      <Panel title="Select approved cases" description="Only the researcher-approved dataset is searchable here.">
        <ErrorNotice error={error} />
        {loading ? <Loading /> : data?.items?.length ? (
          <>
            <div className="researcher-case-select-list">{data.items.map((item) => (
              <label className="researcher-case-select" key={item.case_id}>
                <input type="checkbox" checked={selected.includes(item.case_id)} onChange={() => toggleCase(item.case_id)} disabled={!selected.includes(item.case_id) && selected.length >= 4} />
                <span><strong className="researcher-case-id">{item.case_id.slice(0, 12)}</strong><small>{categoryName(item.predicted_class)} · {formatDate(item.added_at)}</small></span>
              </label>
            ))}</div>
            <div className="researcher-toolbar"><span>{selected.length} selected (2–4 required)</span><button className="portal-button primary" type="button" disabled={selected.length < 2 || compareLoading} onClick={compare}>{compareLoading ? 'Comparing…' : 'Compare selected cases'}</button></div>
          </>
        ) : !error ? <EmptyState title="No eligible cases to compare" description="Comparison becomes available when cases pass the consent and de-identification checks." /> : null}
      </Panel>
      <ErrorNotice error={compareError} />
      {comparison.length > 0 && (
        <div className="researcher-comparison-grid">
          {comparison.map((item) => (
            <Panel title={`Case ${item.case_id.slice(0, 12)}`} description={`${item.category || 'Category unavailable'} · ${formatConfidence(item.confidence)}`} key={item.case_id}>
              <AuthenticatedImage src={item.image_url} alt={`Research case ${item.case_id.slice(0, 12)}`} className="researcher-case-preview" />
              <div className="researcher-case-facts"><div className="researcher-case-fact"><small>Image dimensions</small><strong>{item.scan_information?.width || '—'} × {item.scan_information?.height || '—'}</strong></div><div className="researcher-case-fact"><small>Added</small><strong>{formatDate(item.added_at)}</strong></div></div>
              <p>{item.report_summary?.disclaimer}</p>
              <Link className="portal-text-link" to={`/researcher/cases/${item.case_id}`}>Open case details <ArrowRight size={14} /></Link>
            </Panel>
          ))}
        </div>
      )}
      <div className="researcher-notice">This comparison does not edit patient records and does not infer a clinical diagnosis or image similarity.</div>
    </>
  );
}

export function ResearchAnalyticsPage() {
  const { data, loading, error, reload } = useResearchData('/researcher/analytics');
  return (
    <>
      <PageHeader title="Research Analytics" description="Aggregate statistics calculated from cases that are currently available for research." action={<button className="portal-button secondary" type="button" onClick={reload}><RefreshCw size={14} /> Refresh</button>} />
      <ErrorNotice error={error} />
      {loading ? <Loading /> : error ? null : (
        <>
          <div className="researcher-metric-grid"><Metric label="Dataset size" value={data?.dataset_size ?? 0} note="Eligible, de-identified cases" /><Metric label="Tumor categories" value={data?.category_distribution?.length ?? 0} note="Categories represented" /><Metric label="Confidence records" value={data?.confidence_distribution?.reduce((total, item) => total + item.count, 0) ?? 0} note="Cases with model confidence values" /><Metric label="Image dimension groups" value={data?.image_dimensions?.length ?? 0} note="Available metadata groups" /></div>
          {data?.insufficient_data && <div className="researcher-notice">There is insufficient authorized data to generate research distributions. No sample values are shown.</div>}
          <div className="researcher-card-grid">
            <Panel title="Cases by tumor category" description="Counts from the currently eligible dataset."><BarChart items={data?.category_distribution} labelKey="category" emptyText="Insufficient data for category analysis." /></Panel>
            <Panel title="Prediction confidence distribution" description="Confidence is model output, not disease probability."><BarChart items={data?.confidence_distribution} labelKey="range" emptyText="Confidence distribution is not available." /></Panel>
            <Panel title="Available image dimensions" description="Image width and height from approved scan metadata."><BarChart items={data?.image_dimensions} labelKey="dimensions" emptyText="No approved image metadata is available." /></Panel>
            <Panel title="Dataset additions" description="Eligible cases by record addition date."><BarChart items={data?.dataset_additions} labelKey="date" emptyText="No dataset addition history is available." /></Panel>
          </div>
        </>
      )}
    </>
  );
}

export function SavedCasesPage() {
  const { data, loading, error, reload } = useResearchData('/researcher/saved-cases');
  const [actionError, setActionError] = useState('');
  async function remove(caseId) {
    setActionError('');
    try {
      await apiRequest(`/researcher/saved-cases/${caseId}`, { method: 'DELETE' });
      reload();
    } catch (requestError) {
      setActionError(requestError.message);
    }
  }
  return (
    <>
      <PageHeader title="Saved Cases" description="Your personal saved-case list, limited to records you can still access." action={<Link className="portal-button secondary" to="/researcher/case-explorer"><Search size={15} /> Explore cases</Link>} />
      <Panel title="Your saved research cases" description="Withdrawn or otherwise ineligible cases are automatically excluded.">
        <ErrorNotice error={error || actionError} />
        {loading ? <Loading /> : data?.items?.length ? <div className="researcher-table-wrap">
          <table className="researcher-table"><thead><tr><th>Research case ID</th><th>Category</th><th>Added</th><th>Saved</th><th /></tr></thead><tbody>
            {data.items.map((item) => <tr key={item.case_id}><td><span className="researcher-case-id">{item.case_id.slice(0, 12)}</span></td><td>{categoryName(item.predicted_class)}</td><td>{formatDate(item.added_at)}</td><td>{formatDate(item.saved_at)}</td><td><CaseLink item={item} /> <button className="portal-icon-button" type="button" aria-label={`Remove saved case ${item.case_id.slice(0, 8)}`} onClick={() => remove(item.case_id)}><Trash2 size={15} /></button></td></tr>)}
          </tbody></table>
        </div> : !error ? <EmptyState title="No saved cases" description="Save an eligible case from its details page to find it here." action={<Link className="portal-text-link" to="/researcher/dataset">Browse research dataset <ArrowRight size={14} /></Link>} /> : null}
      </Panel>
    </>
  );
}

export function ResearchReportsPage() {
  const { data, loading, error } = useResearchData('/researcher/reports');
  const [exportError, setExportError] = useState('');
  async function exportSummary() {
    setExportError('');
    try {
      await downloadFile('/researcher/reports/export', 'medvision-research-summary.csv');
    } catch (requestError) {
      setExportError(requestError.message);
    }
  }
  return (
    <>
      <PageHeader title="Research Reports" description="Review de-identified model summaries and export aggregate, non-identifying dataset counts." action={<button className="portal-button secondary" type="button" onClick={exportSummary}><ArrowDownToLine size={15} /> Export aggregate CSV</button>} />
      <ErrorNotice error={error || exportError} />
      <Panel title="Authorized case reports" description="Reports are created from currently eligible cases; withdrawn cases are not listed.">
        {loading ? <Loading /> : data?.items?.length ? <div className="researcher-table-wrap">
          <table className="researcher-table"><thead><tr><th>Case ID</th><th>Category</th><th>Confidence</th><th>Generated</th><th /></tr></thead><tbody>
            {data.items.map((item) => <tr key={item.case_id}><td><span className="researcher-case-id">{item.case_id.slice(0, 12)}</span></td><td>{item.category || 'Not available'}</td><td>{formatConfidence(item.confidence)}</td><td>{formatDate(item.generated_at)}</td><td><Link className="portal-text-link" to={`/researcher/cases/${item.case_id}`}>View report <ArrowRight size={14} /></Link></td></tr>)}
          </tbody></table>
        </div> : !error ? <EmptyState title="No research reports available" description="Reports appear here only for cases meeting current consent and de-identification requirements." /> : null}
      </Panel>
      <div className="researcher-notice">Exports contain aggregate category counts only. No case IDs, patient identifiers, or original filenames are included.</div>
    </>
  );
}

export function ResearchProfilePage() {
  const { profile, profileError, reloadProfile } = useOutletContext();
  const [formValues, setFormValues] = useState(null);
  const [loading, setLoading] = useState(false);
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const avatarInput = useRef(null);

  const form = formValues || {
    name: profile?.name || '',
    institution: profile?.institution || '',
    interests: (profile?.interests || []).join(', '),
  };
  function updateForm(key, value) {
    setFormValues((current) => ({ ...(current || form), [key]: value }));
  }

  async function saveProfile(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/researcher/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name: form.name,
          institution: form.institution,
          interests: form.interests.split(',').map((interest) => interest.trim()).filter(Boolean),
        }),
      });
      await reloadProfile();
      setFormValues(null);
      setNotice('Research profile updated.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  async function uploadAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    setAvatarLoading(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/researcher/profile/avatar', { method: 'POST', body: formData });
      await reloadProfile();
      setNotice('Profile picture updated.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setAvatarLoading(false);
    }
  }

  return (
    <>
      <PageHeader title="Research Profile" description="Manage the researcher account details associated with your verified login." />
      <ErrorNotice error={error || profileError} />
      {notice && <div className="researcher-notice" role="status">{notice}</div>}
      <div className="researcher-card-grid">
        <Panel title="Profile picture" description="This image is visible only in your researcher account.">
          <div className="researcher-profile-avatar">
            {profile?.avatar_url ? <AuthenticatedImage src={profile.avatar_url} alt="Researcher profile" className="researcher-profile-image" /> : <span>{profile?.name?.trim()?.charAt(0)?.toUpperCase() || 'R'}</span>}
          </div>
          <input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={uploadAvatar} />
          <button className="portal-button secondary" type="button" disabled={avatarLoading} onClick={() => avatarInput.current?.click()}><Upload size={15} /> {avatarLoading ? 'Uploading…' : 'Change profile picture'}</button>
        </Panel>
        <Panel title="Research account" description="Email is controlled by the verified account and cannot be changed here.">
          {profileError ? null : profile ? <form className="researcher-form" onSubmit={saveProfile}>
            <label>Researcher name<input value={form.name} onChange={(event) => updateForm('name', event.target.value)} minLength={2} maxLength={100} required /></label>
            <label>Email address<input value={profile.email || ''} readOnly /></label>
            <label>Institution or organization<input value={form.institution} onChange={(event) => updateForm('institution', event.target.value)} maxLength={160} /></label>
            <label>Research interests (comma-separated)<textarea value={form.interests} onChange={(event) => updateForm('interests', event.target.value)} placeholder="e.g. medical imaging, model evaluation" /></label>
            <button className="portal-button primary" type="submit" disabled={loading}>{loading ? 'Saving…' : 'Save profile'}</button>
          </form> : <Loading>Loading researcher profile…</Loading>}
        </Panel>
      </div>
      <div className="researcher-notice"><ShieldCheck size={16} /> Profile data belongs to your researcher account and is never included in patient case responses.</div>
    </>
  );
}

export function ResearchSettingsPage() {
  const { data, loading, error } = useResearchData('/researcher/settings');
  const [preferences, setPreferences] = useState(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const navigate = useNavigate();

  const currentPreferences = preferences || data || { research_updates: false, compact_tables: false };

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true);
    setActionError('');
    try {
      const updated = await apiRequest('/researcher/settings', {
        method: 'PUT',
        body: JSON.stringify(currentPreferences),
      });
      setPreferences(updated);
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    setActionError('');
    if (newPassword !== confirmPassword) {
      setActionError('The new passwords do not match.');
      return;
    }
    setPasswordSaving(true);
    try {
      await apiRequest('/researcher/account/password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      clearAuthSession();
      navigate('/login?role=researcher', { replace: true, state: { notice: 'Password changed. Sign in with your new password.' } });
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setPasswordSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Settings" description="Manage researcher workspace preferences and account security." />
      <ErrorNotice error={error || actionError} />
      {loading ? <Loading /> : error ? null : (
        <div className="researcher-card-grid">
          <Panel title="Workspace preferences" description="Preferences are stored on your researcher account.">
            <form className="researcher-settings-form" onSubmit={saveSettings}>
              <label><span><strong>Research updates</strong><small>Receive research workspace announcements.</small></span><input type="checkbox" checked={currentPreferences.research_updates} onChange={(event) => setPreferences({ ...currentPreferences, research_updates: event.target.checked })} /></label>
              <label><span><strong>Compact data tables</strong><small>Use reduced spacing in researcher tables.</small></span><input type="checkbox" checked={currentPreferences.compact_tables} onChange={(event) => setPreferences({ ...currentPreferences, compact_tables: event.target.checked })} /></label>
              <button className="portal-button primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save preferences'}</button>
            </form>
          </Panel>
          <Panel title="Account security" description="Changing your password revokes all active sessions.">
            <form className="researcher-form" onSubmit={changePassword}>
              <label>Current password<input type="password" autoComplete="current-password" minLength={8} required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
              <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
              <label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
              <button className="portal-button secondary" type="submit" disabled={passwordSaving}>{passwordSaving ? 'Updating…' : 'Change password'}</button>
            </form>
          </Panel>
        </div>
      )}
      <div className="researcher-notice">Research access is revalidated by the backend for every dataset, case, image, report, and saved-case request. This portal cannot grant or extend patient consent.</div>
    </>
  );
}
