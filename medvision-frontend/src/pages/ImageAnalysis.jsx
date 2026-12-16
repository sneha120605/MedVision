import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, FileImage, LockKeyhole, ShieldCheck, Upload, X } from 'lucide-react';
import { apiUpload } from '../lib/api';

const MODEL_API_URL = 'http://127.0.0.1:8001/predict';
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png'];

export default function ImageAnalysisPage() {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [researchConsent, setResearchConsent] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const inputRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const isPatientPortal = location.pathname.startsWith('/patient/');

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function clearFile() {
    setFile(null);
    setPreview('');
    setResult(null);
    setProgress(0);
    setStatus('');
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  }

  function acceptFile(selectedFile) {
    setError('');
    if (!selectedFile) return;
    if (!ALLOWED_TYPES.includes(selectedFile.type)) {
      setError('Choose a JPG or PNG MRI image. Other formats, including DICOM, are not supported.');
      return;
    }
    if (selectedFile.size > MAX_FILE_SIZE) {
      setError('Choose an image smaller than 20 MB.');
      return;
    }

    const objectUrl = URL.createObjectURL(selectedFile);
    const image = new Image();
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        URL.revokeObjectURL(objectUrl);
        setError('The selected file could not be decoded as an image.');
        return;
      }
      setFile(selectedFile);
      setPreview(objectUrl);
      setResult(null);
      setProgress(0);
      setStatus('');
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setError('The selected file is not a readable image.');
    };
    image.src = objectUrl;
  }

  async function handleAnalysis(event) {
    event.preventDefault();
    if (!file) {
      setError('Choose an MRI image before starting analysis.');
      return;
    }

    setLoading(true);
    setError('');
    setResult(null);
    setProgress(0);
    setStatus(isPatientPortal ? 'Uploading image securely…' : 'Sending image to the model…');

    try {
      if (isPatientPortal) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('research_consent', String(researchConsent));
        const analysis = await apiUpload('/patient/analyses', formData, (value) => {
          setProgress(value);
          if (value >= 100) setStatus('Image received. Running the MobileNetV2 prediction…');
        });
        setProgress(100);
        setStatus('Analysis complete. Opening your report…');
        navigate(`/patient/analysis-results/${analysis.analysis_id}`);
        return;
      }

      const formData = new FormData();
      formData.append('file', file);
      const response = await fetch(MODEL_API_URL, { method: 'POST', body: formData });
      let payload;
      try {
        payload = await response.json();
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) throw parseError;
        throw new Error('The model service returned an invalid response.');
      }
      if (!response.ok) {
        throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Prediction failed.');
      }
      setResult(payload);
      setProgress(100);
      setStatus('Prediction complete. This public demonstration does not save the image or result to a patient account.');
    } catch (analysisError) {
      setError(analysisError.message || 'Unable to complete MRI analysis.');
      setStatus('');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`portal-upload-page ${isPatientPortal ? '' : 'public-analysis-page'}`}>
      <header className="portal-page-header">
        <div>
          <p className="portal-eyebrow">{isPatientPortal ? 'PATIENT WORKSPACE' : 'MEDVISION RESEARCH DEMO'}</p>
          <h1>{isPatientPortal ? 'Upload and analyze a brain MRI' : 'Brain MRI analysis'}</h1>
          <p className="portal-page-description">{isPatientPortal ? 'Your image is stored privately and analyzed through the authenticated MedVision API.' : 'Run a research prediction with the existing four-class model. This public demo does not save patient records.'}</p>
        </div>
      </header>

      {!isPatientPortal && (
        <div className="portal-notice warning">
          <AlertCircle size={18} />
          <p><strong>Research prototype—not a diagnosis.</strong> Do not upload identifiable or sensitive medical images to this public demonstration.</p>
        </div>
      )}

      <div className="portal-upload-workflow">
        <section className="portal-panel">
          <div className="portal-panel-header"><div><h2>Select a brain MRI image</h2><p>JPG or PNG · up to 20 MB · image pixels are validated on the server</p></div></div>
          <div className="portal-dropzone">
            {preview
              ? <img className="portal-upload-preview" src={preview} alt="Preview of the selected brain MRI image" />
              : <><span className="portal-upload-icon"><Upload size={23} /></span><h3>Choose a JPG or PNG image</h3><p>The preview is shown before upload.</p></>}
            <div className="portal-upload-actions">
              <button type="button" className="portal-button primary" onClick={() => inputRef.current?.click()}><FileImage size={16} /> {file ? 'Replace image' : 'Choose image'}</button>
              {file && <button type="button" className="portal-button secondary" onClick={clearFile}><X size={15} /> Remove</button>}
            </div>
            <input ref={inputRef} className="portal-visually-hidden" type="file" accept="image/jpeg,image/png" onChange={(event) => acceptFile(event.target.files?.[0])} aria-label="Select a brain MRI image" />
          </div>
          {file && <div className="portal-file-row"><span><FileImage size={19} /></span><div><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · validated image preview</small></div></div>}
          {error && <p className="portal-form-error" role="alert">{error}</p>}
          {status && <div className="portal-upload-status" role="status"><span>{loading ? <span className="portal-spinner" /> : <CheckCircle2 size={17} />}</span><div><strong>{status}</strong>{loading && <div className="portal-progress-track"><span style={{ width: `${progress}%` }} /></div>}</div>{loading && <small>{progress}%</small>}</div>}

          {isPatientPortal && (
            <fieldset className="portal-research-consent">
              <legend><LockKeyhole size={17} /> Research permission for this MRI</legend>
              <p>Allow this MRI image, its AI prediction/report summary, and basic image dimensions to be considered for de-identified medical research?</p>
              <label><input type="radio" name="research-consent" checked={!researchConsent} onChange={() => setResearchConsent(false)} /> <strong>NO — Keep my MRI image and report private</strong> <span>(default)</span></label>
              <label><input type="radio" name="research-consent" checked={researchConsent} onChange={() => setResearchConsent(true)} /> <strong>YES — I voluntarily consent to research use</strong></label>
              <div className="portal-inline-note"><ShieldCheck size={16} /><span>Research is optional and does not affect care. Consent is off by default. A separate research copy is staged privately after analysis; it is not visible to researchers until a trusted review verifies de-identification, including any text burned into the image. Your original image and patient PDF are not changed. You can withdraw permission later.</span></div>
            </fieldset>
          )}

          <button type="button" className="portal-button primary portal-analysis-submit" disabled={!file || loading} onClick={handleAnalysis}>
            {loading ? 'Analyzing…' : 'Upload and analyze MRI'}
          </button>
        </section>

        <section className="portal-panel">
          <div className="portal-panel-header"><div><h2>Analysis workflow</h2><p>What happens to this upload</p></div></div>
          <div className="portal-workflow-list">
            {[
              ['01', 'Validate image', 'Check file type, image data and size'],
              ['02', 'Store privately', isPatientPortal ? 'Authenticated patient-only access' : 'Public demo — no storage'],
              ['03', 'Run model', 'MobileNetV2 · four existing categories'],
              ['04', 'Save report', isPatientPortal ? 'Attach to your patient account' : 'Result shown in this page only'],
            ].map(([number, title, detail], index) => (
              <div className="portal-workflow-step" key={number}><span className={index === 0 && file ? 'done' : ''}>{number}</span><div><strong>{title}</strong><small>{detail}</small></div></div>
            ))}
          </div>
          {result && (
            <div className="portal-public-prediction">
              <span className="portal-report-kicker">MODEL PREDICTION · NOT A DIAGNOSIS</span>
              <h3>{result.predicted_class}</h3>
              <p>Model confidence: <strong>{Number(result.confidence).toFixed(2)}%</strong></p>
              <p>{result.disclaimer || 'Research prototype output, not a medical diagnosis.'}</p>
              <p>Confidence is not the probability of disease. A qualified radiologist must review the full MRI and clinical context.</p>
              <Link className="portal-text-link" to="/login?role=patient">Sign in to save patient analyses <ShieldCheck size={15} /></Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
