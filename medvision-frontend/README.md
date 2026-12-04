# MedVision frontend

MedVision is a React 19 and Vite frontend for an educational brain MRI analysis and research prototype. It uses the existing FastAPI authentication flow and four-class MobileNetV2 model.

## Run locally

```sh
npm install
npm run dev
npm run lint
npm run build
```

Set `VITE_API_URL` in a local `.env` file when the FastAPI server is not at `http://127.0.0.1:8000`. Do not put credentials or secrets in frontend environment variables. The API permits the Vite localhost origins by default.

Start the backend and model API separately; see the backend setup and model requirements in their respective project folders. The backend requires `MONGODB_URL` and `JWT_SECRET_KEY` in its private `.env`; configure mail settings for OTP authentication. Set `PREDICTION_API_URL` if the model API is not at `http://127.0.0.1:8001/predict`.

## Main frontend areas

- Public site: `/`, `/about`, `/features`, `/how-it-works`, `/contact`
- Authentication: `/login` and `/register`
- Patient portal: `/patient`
- Researcher portal: `/researcher`

Patient routes use the authenticated backend API for dashboard statistics, MRI upload and analysis, report viewing, consent management, profile, settings, and export. The API checks account role and patient ownership. Public `/image-analysis` remains a non-persistent model demonstration.

## Privacy and clinical limits

- The backend defaults to private local-disk storage at `medvision-backend/private_uploads` (`MRI_STORAGE_DIR` can override it). This is a development setup, not production-grade medical-image storage or a backup strategy.
- Uploads are restricted to JPEG/PNG, 20 MB and 40 megapixels; the server re-encodes them to strip file metadata. Text or identifiers embedded in the image pixels are not removed.
- Per-analysis research consent defaults to NO and is audited. Research API results are restricted to records with current consent and explicit de-identification eligibility. No de-identification pipeline is configured, so new records are excluded from researcher results even when consent is granted.
- “Ask MedVision” provides curated, rule-based educational responses; it is not connected to a generative medical AI or a clinician.
- The model returns only one of four categories and a confidence score. It does not establish a diagnosis, tumor size/location, segmentation, grade, stage, MRI quality, or orientation. “No Tumor” does not rule out other conditions.
- The report is educational, not a clinical record or treatment plan. Discuss the complete MRI and its radiology report with a qualified clinician.
- Password changes invalidate existing sessions. Account deletion currently records a request for follow-up; it does not automatically erase patient records. Notification preferences are stored but do not yet trigger email or push notifications.

Do not use this prototype to make clinical decisions or upload real patient data outside an appropriately secured and authorized environment.
