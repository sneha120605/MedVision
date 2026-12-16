
import {
  ArrowLeft,
  ArrowRight,
  Activity,
  Brain,
  CheckCircle2,
  LockKeyhole,
  Microscope,
  ShieldCheck,
  UserRound,
  Mail,
  KeyRound
} from 'lucide-react';

import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../lib/api';

export default function AuthPages({ mode }) {
  const [searchParams] = useSearchParams();

  const [role, setRole] = useState(
    () => searchParams.get('role') === 'researcher'
      ? 'researcher'
      : 'patient'
  );

  const [loading, setLoading] = useState(false);
  const location = useLocation();
  const [success, setSuccess] = useState(() => location.state?.notice || '');
  const [error, setError] = useState(() => {
    if (location.state?.accessDenied === 'researcher') {
      return 'Researcher access is not yet enabled for this account. Please request Researcher access.';
    }
    if (location.state?.accessDenied === 'patient') {
      return 'Patient access is not yet enabled for this account. Please request Patient access.';
    }
    return location.state?.loginError || location.state?.logoutError || '';
  });

  // OTP verification states
  const [otpPurpose, setOtpPurpose] = useState(null);
  const [otp, setOtp] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [requestAccessAvailable, setRequestAccessAvailable] = useState(
    () => location.state?.accessDenied === role,
  );
  const [roleRequestPending, setRoleRequestPending] = useState(false);
  const [requestAccessLoading, setRequestAccessLoading] = useState(false);
  const formRef = useRef(null);

  const navigate = useNavigate();
  const isRegister = mode === 'register';

  // ---------------------------------------
  // 1. REGISTRATION / LOGIN FORM SUBMISSION
  // ---------------------------------------

  async function beginSelectedPortalLogin(email, password) {
    const result = await apiRequest('/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, active_portal: role }),
    });
    if (!result.otp_sent || result.active_portal !== role) {
      throw new Error('The server did not confirm the selected portal. Please try again.');
    }

    setPendingEmail(result.email || email);
    setOtp('');
    setOtpPurpose('login');
    setRequestAccessAvailable(false);
    setRoleRequestPending(false);
    setSuccess(`${role === 'researcher' ? 'Researcher' : 'Patient'} access is confirmed. A login OTP was sent to your email.`);
  }

  async function handleSubmit(event) {
    event.preventDefault();

    const form = event.currentTarget;

    setLoading(true);
    setError('');
    setSuccess('');
    setRequestAccessAvailable(false);
    setRoleRequestPending(false);

    const formData = new FormData(form);

    const data = {
      email: formData.get('email').trim(),
      password: formData.get('password')
    };

    if (!isRegister) {
      data.active_portal = role;
    }

    // Add registration-specific information
    if (isRegister) {
      data.name = formData.get('name').trim();

      if (role === 'researcher') {
        data.institution =
          formData.get('institution')?.trim() || null;
      }
    }

    try {
      // Registration and login use different endpoints
      const endpoint = isRegister
        ? `/register/${role}`
        : '/login';

      const result = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify(data),
      });

      // Backend has sent OTP to the user's email
      if (result.otp_sent) {
        if (!isRegister && result.active_portal !== role) {
          throw new Error('The server did not confirm the selected portal. Please try again.');
        }
        setPendingEmail(result.email || data.email);
        setOtp('');
        setOtpPurpose(isRegister ? 'registration' : 'login');

        setSuccess(
          isRegister
            ? 'Registration OTP sent successfully!'
            : 'Login security OTP sent successfully!'
        );

        return;
      }

      throw new Error(
        'OTP could not be sent. Please try again.'
      );

    } catch (err) {
      if (isRegister && err.message === 'An account with this email already exists.') {
        setError(`This email is already registered with MedVision. You can request ${role === 'researcher' ? 'Researcher' : 'Patient'} access using your existing account.`);
        setRequestAccessAvailable(true);
      } else if (!isRegister && err.message.includes(`${role === 'researcher' ? 'Researcher' : 'Patient'} access`)) {
        setError(`${role === 'researcher' ? 'Researcher' : 'Patient'} access is not yet enabled for this account. Please request ${role === 'researcher' ? 'Researcher' : 'Patient'} access.`);
        setRequestAccessAvailable(true);
      } else {
        setError(err.message || 'Unable to connect to the server.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function requestAdditionalRole() {
    if (!formRef.current) return;
    const formData = new FormData(formRef.current);
    setRequestAccessLoading(true);
    setError('');
    setSuccess('');
    try {
      const request = await apiRequest('/role-access-requests', {
        method: 'POST',
        body: JSON.stringify({
          email: formData.get('email')?.toString().trim(),
          password: formData.get('password')?.toString(),
          requested_role: role,
          research_institution: role === 'researcher'
            ? formData.get('institution')?.toString().trim() || null
            : null,
        }),
      });
      setRequestAccessAvailable(false);
      if (request.already_authorized) {
        setRoleRequestPending(false);
        await beginSelectedPortalLogin(
          formData.get('email')?.toString().trim(),
          formData.get('password')?.toString(),
        );
        return;
      }
      if (request.otp_sent) {
        setPendingEmail(request.email);
        setOtp('');
        setOtpPurpose('role-request');
        setSuccess('A verification code was sent to the email address on your existing account.');
      } else {
        setRoleRequestPending(request.request_status === 'pending' || request.request_status === 'reviewing');
        setSuccess(request.message || 'Your portal access request is awaiting administrator review.');
      }
    } catch (requestError) {
      setError(requestError.message || 'Unable to submit the portal access request.');
    } finally {
      setRequestAccessLoading(false);
    }
  }

  // ---------------------------------------
  // 2. VERIFY REGISTRATION / LOGIN OTP
  // ---------------------------------------

  
async function handleVerifyOTP(event) {
  event.preventDefault();

  setLoading(true);
  setError('');
  setSuccess('');

  try {
    const endpoint = otpPurpose === 'role-request'
      ? '/role-access-requests/verify'
      : otpPurpose === 'registration'
        ? '/verify-registration-otp'
        : '/verify-login-otp';

    const result = await apiRequest(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        email: pendingEmail,
        otp,
        ...(otpPurpose === 'role-request'
          ? { requested_role: role }
          : { active_portal: role }),
      }),
    });

    if (otpPurpose === 'role-request') {
      setOtpPurpose(null);
      setOtp('');
      setRequestAccessAvailable(false);
      setRoleRequestPending(true);
      setSuccess(result.admin_notification_sent === false
        ? 'Your verified request is pending administrator approval. The admin email alert failed, but the request is saved for review. Your current access has not changed.'
        : 'Your verified portal access request is pending administrator approval. Your current access has not changed.');
      return;
    }

    const activePortal = result.active_portal || result.role;
    const authorizedRoles = result.authorized_roles || [result.role];
    if (!['patient', 'researcher'].includes(activePortal)
      || !Array.isArray(authorizedRoles)
      || !authorizedRoles.includes(activePortal)) {
      throw new Error('Authorized account roles were not received from the server.');
    }
    if (activePortal !== role) {
      throw new Error('The server did not confirm the selected portal. Please sign in again.');
    }

    const isRegistrationOtp = otpPurpose === 'registration';
    if (isRegistrationOtp && !result.email_verified) {
      throw new Error('Email verification was unsuccessful.');
    }

    if (!result.access_token) {
      throw new Error(
        isRegistrationOtp
          ? 'Registration token was not received from the server.'
          : 'Login token was not received from the server.'
      );
    }

    // Store token for both new and existing users
    sessionStorage.setItem('medvision_token', result.access_token);
    sessionStorage.setItem('medvision_role', activePortal);
    sessionStorage.setItem('medvision_active_portal', activePortal);
    sessionStorage.setItem('medvision_authorized_roles', JSON.stringify(authorizedRoles));

    setSuccess(
      isRegistrationOtp
        ? 'Email verified! Your account has been created successfully.'
        : 'Login successful! Welcome to MedVision.'
    );

    // Redirect to the appropriate dashboard
    setTimeout(() => {
      navigate(activePortal === 'researcher' ? '/researcher/dashboard' : '/patient/dashboard', { replace: true });
    }, 1500);

  } catch (err) {
    setError(
      err.message || 'Unable to verify OTP. Please try again.'
    );
  } finally {
    setLoading(false);
  }
}


  // ---------------------------------------
  // 3. BACK TO FORM
  // ---------------------------------------

  function handleBackFromOTP() {
    const wasRoleRequest = otpPurpose === 'role-request';
    setOtpPurpose(null);
    setOtp('');
    setError('');
    setSuccess('');
    setPendingEmail('');
    setRequestAccessAvailable(wasRoleRequest);
  }

  async function checkRoleAccessStatus() {
    if (!formRef.current) return;
    const formData = new FormData(formRef.current);
    setRequestAccessLoading(true);
    setError('');
    try {
      const request = await apiRequest('/role-access-requests', {
        method: 'POST',
        body: JSON.stringify({
          email: formData.get('email')?.toString().trim(),
          password: formData.get('password')?.toString(),
          requested_role: role,
        }),
      });
      if (request.already_authorized) {
        setRoleRequestPending(false);
        await beginSelectedPortalLogin(
          formData.get('email')?.toString().trim(),
          formData.get('password')?.toString(),
        );
        return;
      }
      if (request.otp_sent) {
        setPendingEmail(request.email);
        setOtp('');
        setOtpPurpose('role-request');
        setRoleRequestPending(false);
        setSuccess('Your request status could not be found. Verify your account again to submit a request.');
        return;
      }
      setRoleRequestPending(request.request_status === 'pending' || request.request_status === 'reviewing');
      setSuccess(request.message || 'Your request is pending administrator approval. Researcher access will be available after approval.');
    } catch (requestError) {
      setError(requestError.message || 'Unable to refresh the portal access status.');
    } finally {
      setRequestAccessLoading(false);
    }
  }

  // ---------------------------------------
  // 4. MAIN UI
  // ---------------------------------------

  return (
    <div className="auth-page">

      {/* LEFT SIDE */}

      <section className="auth-story">

        <Link className="auth-back-link" to="/">
          <ArrowLeft size={16} /> Back to MedVision
        </Link>

        <Link className="auth-brand" to="/">
          <span><Activity size={21} /></span>
          MedVision
        </Link>

        <div className="auth-story-content">

          <div className="auth-story-icon">
            <Brain size={28} />
          </div>

          <p className="auth-eyebrow">
            MEDICAL IMAGING, WITH PURPOSE
          </p>

          <h1>
            A thoughtful workspace for better research.
          </h1>

          <p className="auth-story-copy">
            Explore a privacy-first medical imaging platform
            concept, designed around clear patient choice
            and responsible research.
          </p>

          <div className="auth-story-points">

            <div>
              <ShieldCheck size={18} />
              <span>Consent-led research access</span>
            </div>

            <div>
              <LockKeyhole size={18} />
              <span>Privacy boundaries built into the experience</span>
            </div>

            <div>
              <CheckCircle2 size={18} />
              <span>Secure account registration</span>
            </div>

          </div>

        </div>

        <p className="auth-story-footer">
          Educational and research prototype • Not a diagnostic service
        </p>

      </section>

      {/* RIGHT SIDE */}

      <section className="auth-form-side">

        <div className="auth-form-wrap">

          <div className="auth-mobile-brand">
            <Activity size={20} /> MedVision
          </div>

          {/* OTP VERIFICATION SCREEN */}

          {otpPurpose ? (

            <>

              <div className="auth-form-heading">

                <div className="auth-story-icon">
                  {otpPurpose === 'registration'
                    ? <Mail size={25} />
                    : <KeyRound size={25} />
                  }
                </div>

                <p className="auth-eyebrow">
                  {otpPurpose === 'registration'
                    ? 'EMAIL VERIFICATION'
                    : otpPurpose === 'role-request'
                      ? 'VERIFY ACCESS REQUEST'
                      : 'TWO-FACTOR AUTHENTICATION'
                  }
                </p>

                <h2>
                  {otpPurpose === 'registration'
                    ? 'Verify your email address'
                    : otpPurpose === 'role-request'
                      ? `Verify your ${role} access request`
                      : 'Verify your login'
                  }
                </h2>

                <p>
                  {otpPurpose === 'registration'
                    ? "We've sent a 6-digit verification code to your registered email address."
                    : otpPurpose === 'role-request'
                      ? "We've sent a 6-digit code to the email on your existing account. Verification submits a request; it does not grant access."
                      : "We've sent a 6-digit security code to your registered email address. Enter it to complete login."
                  }
                </p>

              </div>

              <div className="auth-demo-note">
                <ShieldCheck size={17} />

               <span>
  <strong>Check your inbox.</strong>
  {' '}
  {otpPurpose === 'registration'
    ? 'Your registration OTP is valid for 5 minutes.'
    : otpPurpose === 'role-request'
      ? 'Your access request code is valid for 5 minutes.'
      : 'Your MFA code is valid for 5 minutes.'}
</span>
              </div>

              <div className="auth-form">

                <label>
                  Email address

                  <input
                    type="email"
                    value={pendingEmail}
                    readOnly
                  />
                </label>

                <form onSubmit={handleVerifyOTP}>

                  <label>
                    {otpPurpose === 'registration'
                      ? 'Enter 6-digit OTP'
                      : otpPurpose === 'role-request'
                        ? 'Enter 6-digit verification code'
                        : 'Enter 6-digit MFA Code'}

                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder={otpPurpose === 'role-request' ? 'Enter your verification code' : 'Enter your MFA code'}
                      value={otp}
                      onChange={(event) => {
                        const value = event.target.value
                          .replace(/\D/g, '')
                          .slice(0, 6);

                        setOtp(value);
                      }}
                      maxLength={6}
                      pattern="[0-9]{6}"
                      required
                    />
                  </label>

                  {error && (
                    <p className="auth-error" role="alert">
                      {error}
                    </p>
                  )}

                  {success && (
                    <p className="auth-success" role="status">
                      <CheckCircle2 size={19} />
                      {success}
                    </p>
                  )}

                  <button
                    className="auth-submit"
                    type="submit"
                    disabled={loading || otp.length !== 6}
                  >
                    {loading
                      ? 'Verifying...'
                      : otpPurpose === 'registration'
                        ? 'Verify OTP'
                        : otpPurpose === 'role-request'
                          ? 'Verify access request'
                          : 'Verify MFA Code'}

                    <ArrowRight size={17} />
                  </button>

                </form>

                <button
                  type="button"
                  className="auth-back-link"
                  style={{
                    marginTop: '20px',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer'
                  }}
                  onClick={handleBackFromOTP}
                >
                  <ArrowLeft size={16} />

                  {otpPurpose === 'registration'
                    ? 'Back to registration'
                    : otpPurpose === 'role-request'
                      ? 'Back to access request'
                      : 'Back to login'
                  }
                </button>

              </div>

            </>

          ) : (

            /* REGISTRATION / LOGIN SCREEN */

            <>

              <div className="auth-form-heading">

                <p className="auth-eyebrow">
                  {isRegister ? 'GET STARTED' : 'WELCOME BACK'}
                </p>

                <h2>
                  {isRegister
                    ? 'Create your workspace'
                    : 'Sign in to MedVision'
                  }
                </h2>

                <p>
                  {isRegister
                    ? 'Choose how you plan to use the platform.'
                    : 'Select your account type to continue.'
                  }
                </p>

              </div>

              <div
                className="auth-role-picker"
                role="group"
                aria-label="Choose account type"
              >

                <button
                  type="button"
                  className={role === 'patient' ? 'selected' : ''}
                  onClick={() => {
                    setRole('patient');
                    setError('');
                    setSuccess('');
                    setRequestAccessAvailable(false);
                    setRoleRequestPending(false);
                  }}
                >
                  <UserRound size={18} />

                  <span>
                    <strong>Patient</strong>
                    <small>Manage your imaging journey</small>
                  </span>
                </button>

                <button
                  type="button"
                  className={role === 'researcher' ? 'selected' : ''}
                  onClick={() => {
                    setRole('researcher');
                    setError('');
                    setSuccess('');
                    setRequestAccessAvailable(false);
                    setRoleRequestPending(false);
                  }}
                >
                  <Microscope size={18} />

                  <span>
                    <strong>Researcher</strong>
                    <small>Explore approved research</small>
                  </span>
                </button>

              </div>

              <div className="auth-demo-note">
                <ShieldCheck size={17} />

                <span>
                  <strong>
                    {isRegister
                      ? 'Secure registration.'
                      : 'Secure login.'
                    }
                  </strong>

                  {' '}

                  {isRegister
                    ? 'Your account details will be saved according to your selected role.'
                    : 'Your identity will be verified using an email OTP.'
                  }
                </span>
              </div>

              <form
                ref={formRef}
                className="auth-form"
                onSubmit={handleSubmit}
              >

                {/* NAME - REGISTRATION ONLY */}

                {isRegister && (
                  <label>
                    {role === 'patient'
                      ? 'Your name'
                      : 'Researcher name'
                    }

                    <input
                      type="text"
                      name="name"
                      autoComplete="name"
                      placeholder="Enter your name"
                      required
                    />
                  </label>
                )}

                {/* EMAIL */}

                <label>
                  Email address

                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                  />
                </label>

                {/* INSTITUTION - RESEARCHER ONLY */}

                {isRegister && role === 'researcher' && (
                  <label>
                    Research institution

                    <span className="auth-optional">
                      (optional)
                    </span>

                    <input
                      type="text"
                      name="institution"
                      autoComplete="organization"
                      placeholder="Institution or research group"
                    />
                  </label>
                )}

                {/* PASSWORD */}

                <label>
                  Password

                  <input
                    type="password"
                    name="password"
                    autoComplete={
                      isRegister
                        ? 'new-password'
                        : 'current-password'
                    }
                    placeholder="Enter your password"
                    minLength={8}
                    required
                  />
                </label>

                {/* PATIENT CONSENT NOTE */}

                {isRegister && role === 'patient' && (
                  <p className="auth-consent-note">
                    <LockKeyhole size={15} />

                    Research participation is optional and managed
                    separately. Creating an account does not grant
                    research access.
                  </p>
                )}

                {/* ERROR */}

                {error && (
                  <p className="auth-error" role="alert">
                    {error}
                  </p>
                )}

                {requestAccessAvailable && (
                  <button
                    className="auth-submit"
                    type="button"
                    onClick={requestAdditionalRole}
                    disabled={requestAccessLoading}
                  >
                    {requestAccessLoading ? 'Verifying existing account…' : `Request ${role === 'researcher' ? 'Researcher' : 'Patient'} Access`}
                    <ArrowRight size={17} />
                  </button>
                )}

                {roleRequestPending && (
                  <button
                    className="auth-submit"
                    type="button"
                    onClick={checkRoleAccessStatus}
                    disabled={requestAccessLoading}
                  >
                    {requestAccessLoading
                      ? 'Checking access…'
                      : `Check ${role === 'researcher' ? 'Researcher' : 'Patient'} access status`}
                    <ArrowRight size={17} />
                  </button>
                )}

                {/* SUCCESS */}

                {success && (
                  <p className="auth-success" role="status">
                    <CheckCircle2 size={19} />
                    {success}
                  </p>
                )}

                {/* SUBMIT */}

                <button
                  className="auth-submit"
                  type="submit"
                  disabled={loading}
                >
                  {loading
                    ? 'Please wait...'
                    : isRegister
                      ? `Create ${role} account`
                      : `Continue as ${role}`
                  }

                  <ArrowRight size={17} />
                </button>

              </form>

              {/* SWITCH LOGIN / REGISTER */}

              <p className="auth-switch">
                {isRegister
                  ? 'Already have an account?'
                  : 'New to MedVision?'
                }

                {' '}

                <Link to={isRegister ? '/login' : '/register'}>
                  {isRegister
                    ? 'Sign in'
                    : 'Create an account'
                  }
                </Link>
              </p>

              <p className="auth-privacy-footnote">
                Do not enter real patient details or upload private
                medical images in this demonstration.
              </p>

            </>

          )}

        </div>

      </section>

    </div>
  );
}
