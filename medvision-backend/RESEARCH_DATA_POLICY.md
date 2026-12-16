# Research data handling

This document describes the controls implemented in MedVision. It is not a substitute for an institution's legal, ethics-board, or records-retention policy.

## Consent and staging

Research consent is per MRI analysis and defaults to off. A previous consent does not carry forward to a new upload. An affirmative choice permits the MRI image, the allowlisted AI summary, and image dimensions to be considered for research. The original patient image and patient PDF are not modified or served to researchers.

The backend records consent dates, version, withdrawal status, and permitted data categories in `research_consents`. Once analysis is complete, it creates a separate random-ID record in `research_dataset`, a separately named private image copy, and a private mapping in `research_case_mappings`. The mapping contains the patient and analysis references and the private copy's storage key; it is never returned by researcher APIs. Research dataset documents contain no patient ID, analysis ID, name, email, phone, address, or original filename.

The upload pipeline re-encodes supported JPG/PNG files, which strips embedded file metadata. It cannot reliably detect identifiers burned into image pixels. The staged image therefore remains inaccessible to researchers until a trusted reviewer checks the actual image and confirms or creates a clean copy. The researcher report is generated from an allowlist of model output; the original patient PDF is never reused.

## Review gate

New records start with `status: "pending_review"`, `deidentified: false`, and `research_eligible: false`. The configured administrator can open the **Research de-identification review** page from either portal. Its queue returns anonymous case IDs only; viewing a staged image is restricted to that reviewer and audited. Reviewers must inspect the pixels for burned-in identifiers, upload a clean copy, and attest that the copy contains no patient-identifying information. The server re-encodes the upload to remove file metadata; re-encoding alone does not remove identifiers visible in the pixels.

Approval updates the consent, dataset, private mapping, and audit record in a MongoDB transaction. It stores the reviewed image under a generated private key, removes the superseded staged copy, and marks the record eligible. The case then appears in the Researcher Dataset under its anonymous research case ID. Researcher APIs never return patient names, email addresses, patient IDs, original filenames, or the private case mapping.

The researcher API also checks the mapping, current consent, patient account validity, completed analysis, and private image existence on every access. Pending cases remain inaccessible to ordinary patient and researcher accounts. `ADMIN_EMAIL` must be configured and the administrator must sign in with that verified account to review them.

## Withdrawal and exports

Withdrawal first changes the current consent state, so researcher API checks reject the case immediately. The active `research_dataset` record, private research image copy, and case mapping are then removed. The original patient MRI, analysis, and patient report remain in the patient account. Saved-case links stop resolving because every request rechecks current eligibility.

MedVision can block future API access and remove its active copy, but it cannot remotely erase files or screenshots that a researcher previously downloaded. Aggregate CSV exports contain category counts rather than case-level data. The application does not currently define a retention period or enforce deletion of researcher-held exports; the institution must set and communicate that policy before production use.
