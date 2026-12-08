import { type FormEvent, type ReactNode, useState } from 'react';
import type { RoleChoice } from '../../core';
import { useAppHooks } from '../../state';
import { BRAND } from '../shared/theme';

export interface AuthGateProps {
  /** Fallback season shown on the sign-in panel before sign-in when Firestore `config/app` is not yet readable. */
  defaultSeasonLabel?: string;
  children: ReactNode;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function roleTitle(choice: RoleChoice): string {
  if (choice.role === 'super_admin') return 'League HQ';
  const div = choice.divisionLabel?.split('·')[0]?.trim() || choice.divisionId || 'Division';
  const roleLabel =
    choice.role === 'commissioner'
      ? 'Commissioner'
      : choice.role === 'coach'
        ? 'Coach'
        : 'Evaluator';
  return `${div} · ${roleLabel}`;
}

function roleSubtitle(choice: RoleChoice): string {
  if (choice.role === 'super_admin') return 'Seasons, divisions, and commissioners';
  if (choice.role === 'commissioner') return 'Player Details, board and draft';
  if (choice.role === 'coach') return choice.teamLabel ?? choice.divisionLabel ?? 'Coach live view';
  return choice.divisionLabel ?? 'Tryout evaluations';
}

function firstNameOf(displayName: string, email: string): string {
  const cleaned = displayName.trim();
  if (cleaned) return cleaned.split(/\s+/)[0];
  return email.split('@')[0] || 'there';
}

/**
 * Full D24 sign-in & role-routing gate matching `docs/mocks/SignIn.png`.
 *
 * - `loading`: spinner card
 * - `signed_out`: Google + emailed sign-in link (no passwords), optional `notice` for expired links
 * - `email_link_sent`: "Check your email" with "Use a different email" & "Resend link"
 * - `confirm_email`: opened email link on another device — asks for email + Continue
 * - `not_set_up`: "You're not set up yet" + "Try another email"
 * - `choose_role`: multi-role chooser (always shown when >1 role; auto-skipped for 1 role by `useAuth`)
 * - `ready`: renders `children`
 */
export function AuthGate({ defaultSeasonLabel = 'Spring 2027', children }: AuthGateProps) {
  const { useAuth } = useAppHooks();
  const auth = useAuth();
  const [emailInput, setEmailInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (auth.status === 'ready') {
    return <>{children}</>;
  }

  const seasonHeading = auth.seasonLabel || defaultSeasonLabel;
  const displayedError = localError ?? (auth.status === 'signed_out' && auth.notice ? null : auth.command.error);

  const handleSendLink = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = emailInput.trim().toLowerCase();
    if (!EMAIL_RE.test(cleaned)) {
      setLocalError('Enter a full email address, like you@example.com.');
      return;
    }
    setLocalError(null);
    await auth.sendEmailLink(cleaned);
  };

  const handleConfirmEmail = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = emailInput.trim().toLowerCase();
    if (!EMAIL_RE.test(cleaned)) {
      setLocalError('Enter a full email address, like you@example.com.');
      return;
    }
    setLocalError(null);
    await auth.confirmEmailLink(cleaned);
  };

  const handleResend = async () => {
    if (!auth.emailLinkSentTo) return;
    setLocalError(null);
    await auth.sendEmailLink(auth.emailLinkSentTo);
  };

  const handleCancelLink = () => {
    setLocalError(null);
    auth.cancelEmailLink();
  };

  const handleSignOut = async () => {
    setLocalError(null);
    setEmailInput('');
    await auth.signOut();
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: BRAND.pageBg,
        color: BRAND.ink,
        fontFamily: 'Inter, system-ui, sans-serif',
        display: 'flex',
        flexWrap: 'wrap',
      }}
    >
      {/* Left brand panel — navy with subtle red top accent stripe (D24, D25) */}
      <aside
        style={{
          flex: '0 0 420px',
          minWidth: 280,
          background: BRAND.navy,
          borderTop: `6px solid ${BRAND.redAccent}`,
          color: '#FFFFFF',
          padding: '50px 44px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.08em',
              color: '#DCE6F4',
            }}
          >
            14TH WARD YOUTH BASEBALL
          </span>
          <span
            style={{
              fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif",
              fontSize: 40,
              fontWeight: 700,
              lineHeight: 1.1,
            }}
          >
            {seasonHeading ? `${seasonHeading} Draft` : 'Draft'}
          </span>
        </div>
      </aside>

      {/* Right auth card container */}
      <main
        style={{
          flex: '1 1 420px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 420,
            background: BRAND.surface,
            border: `1px solid ${BRAND.border}`,
            borderRadius: 16,
            padding: 32,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
          }}
        >
          {auth.status === 'loading' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h1 style={headingStyle}>Signing you in…</h1>
              <span style={{ fontSize: 14, color: BRAND.inkMuted }}>
                Checking your division access.
              </span>
            </div>
          )}

          {auth.status === 'signed_out' && (
            <>
              <h1 style={headingStyle}>Sign in</h1>
              <span style={{ fontSize: 14, color: BRAND.inkMuted }}>
                Use the email your commissioner or league admin added.
              </span>

              {auth.notice && (
                <div
                  role="alert"
                  style={{
                    background: BRAND.warnRedBg,
                    border: `1px solid ${BRAND.warnRedBorder}`,
                    borderRadius: 10,
                    padding: '10px 12px',
                    fontSize: 13,
                    color: BRAND.warnRed,
                  }}
                >
                  {auth.notice}
                </div>
              )}

              <button
                type="button"
                disabled={auth.command.pending}
                onClick={() => {
                  setLocalError(null);
                  void auth.signInWithGoogle();
                }}
                style={{
                  font: 'inherit',
                  fontSize: 15,
                  fontWeight: 600,
                  minHeight: 48,
                  borderRadius: 10,
                  border: `1.5px solid ${BRAND.borderStrong}`,
                  background: BRAND.surface,
                  color: BRAND.ink,
                  cursor: auth.command.pending ? 'not-allowed' : 'pointer',
                  opacity: auth.command.pending ? 0.65 : 1,
                }}
              >
                Continue with Google
              </button>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 12,
                  color: BRAND.inkSubtle,
                }}
              >
                <span style={{ flex: 1, height: 1, background: BRAND.border }} />
                <span>or use any email</span>
                <span style={{ flex: 1, height: 1, background: BRAND.border }} />
              </div>

              <form onSubmit={handleSendLink} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label htmlFor="auth-email" style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={emailInput}
                  onChange={(ev) => {
                    setEmailInput(ev.target.value);
                    setLocalError(null);
                  }}
                  style={{
                    font: 'inherit',
                    fontSize: 15,
                    height: 48,
                    padding: '0 14px',
                    border: `1.5px solid ${BRAND.borderStrong}`,
                    borderRadius: 10,
                    marginTop: -6,
                    boxSizing: 'border-box',
                  }}
                />
                <button
                  type="submit"
                  disabled={auth.command.pending}
                  style={primaryButtonStyle(auth.command.pending)}
                >
                  Email me a sign-in link
                </button>
              </form>

              {displayedError && (
                <span role="alert" style={{ fontSize: 12, color: BRAND.warnRed }}>
                  {displayedError}
                </span>
              )}
            </>
          )}

          {auth.status === 'email_link_sent' && (
            <>
              <h1 style={headingStyle}>Check your email</h1>
              <span style={{ fontSize: 15, color: '#374151', lineHeight: 1.5 }}>
                We sent a sign-in link to <strong>{auth.emailLinkSentTo}</strong>. Open it on this device to
                sign in. The link works once and expires in 1 hour.
              </span>
              <span style={{ fontSize: 13, color: BRAND.inkSubtle, lineHeight: 1.5 }}>
                Don’t see it? Check spam or promotions, or resend.
              </span>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" onClick={handleCancelLink} style={secondaryButtonStyle(false)}>
                  Use a different email
                </button>
                <button
                  type="button"
                  disabled={auth.command.pending}
                  onClick={() => void handleResend()}
                  style={secondaryButtonStyle(auth.command.pending)}
                >
                  Resend link
                </button>
              </div>
              {displayedError && (
                <span role="alert" style={{ fontSize: 12, color: BRAND.warnRed }}>
                  {displayedError}
                </span>
              )}
            </>
          )}

          {auth.status === 'confirm_email' && (
            <>
              <h1 style={headingStyle}>Confirm your email</h1>
              <span style={{ fontSize: 14, color: BRAND.inkMuted, lineHeight: 1.5 }}>
                You opened this sign-in link on a different device. Enter the email address the link was
                sent to so we can finish signing you in.
              </span>
              <form onSubmit={handleConfirmEmail} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label htmlFor="confirm-email" style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>
                  Email
                </label>
                <input
                  id="confirm-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={emailInput}
                  onChange={(ev) => {
                    setEmailInput(ev.target.value);
                    setLocalError(null);
                  }}
                  style={{
                    font: 'inherit',
                    fontSize: 15,
                    height: 48,
                    padding: '0 14px',
                    border: `1.5px solid ${BRAND.borderStrong}`,
                    borderRadius: 10,
                    marginTop: -6,
                    boxSizing: 'border-box',
                  }}
                />
                <button
                  type="submit"
                  disabled={auth.command.pending}
                  style={primaryButtonStyle(auth.command.pending)}
                >
                  Continue
                </button>
              </form>
              <button type="button" onClick={handleCancelLink} style={ghostButtonStyle}>
                Use a different email
              </button>
              {displayedError && (
                <span role="alert" style={{ fontSize: 12, color: BRAND.warnRed }}>
                  {displayedError}
                </span>
              )}
            </>
          )}

          {auth.status === 'not_set_up' && (
            <>
              <h1 style={headingStyle}>You’re not set up yet</h1>
              <span style={{ fontSize: 15, color: '#374151', lineHeight: 1.5 }}>
                <strong>{auth.user?.email}</strong> isn’t on any division’s list
                {seasonHeading ? ` for ${seasonHeading}` : ''}.
              </span>
              <span style={{ fontSize: 14, color: BRAND.inkMuted, lineHeight: 1.5 }}>
                Ask your division commissioner to add this email (coaches), or your league admin
                (commissioners). If you use a different email for baseball, try that one.
              </span>
              <button
                type="button"
                disabled={auth.command.pending}
                onClick={() => void handleSignOut()}
                style={primaryButtonStyle(auth.command.pending)}
              >
                Try another email
              </button>
            </>
          )}

          {auth.status === 'choose_role' && auth.user && (
            <>
              <h1 style={headingStyle}>Welcome, {firstNameOf(auth.user.displayName, auth.user.email)}</h1>
              <span style={{ fontSize: 14, color: BRAND.inkMuted }}>
                Signed in as {auth.user.email}. You’ll stay signed in on this device.
              </span>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: BRAND.inkMuted,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                YOUR ACCESS{seasonHeading ? ` · ${seasonHeading.toUpperCase()}` : ''}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {auth.choices.map((choice) => {
                  const key = `${choice.role}:${choice.divisionId ?? 'league'}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => auth.chooseRole(choice)}
                      style={{
                        font: 'inherit',
                        textAlign: 'left',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        border: `1px solid ${BRAND.border}`,
                        borderRadius: 10,
                        padding: '12px 14px',
                        background: BRAND.surface,
                        color: BRAND.ink,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span style={{ fontSize: 15, fontWeight: 700 }}>{roleTitle(choice)}</span>
                        <span style={{ fontSize: 13, color: BRAND.inkMuted }}>{roleSubtitle(choice)}</span>
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 700, color: BRAND.navy }}>Open ›</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={auth.command.pending}
                onClick={() => void handleSignOut()}
                style={ghostButtonStyle}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

const headingStyle = {
  margin: 0,
  fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif",
  fontSize: 26,
  fontWeight: 700,
} as const;

function primaryButtonStyle(disabled: boolean) {
  return {
    font: 'inherit',
    fontSize: 15,
    fontWeight: 700,
    minHeight: 48,
    borderRadius: 10,
    border: 'none',
    background: BRAND.navy,
    color: '#FFFFFF',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.65 : 1,
  } as const;
}

function secondaryButtonStyle(disabled: boolean) {
  return {
    font: 'inherit',
    flex: 1,
    fontSize: 14,
    fontWeight: 600,
    minHeight: 44,
    borderRadius: 10,
    border: `1.5px solid ${BRAND.borderStrong}`,
    background: BRAND.surface,
    color: BRAND.ink,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.65 : 1,
  } as const;
}

const ghostButtonStyle = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 40,
  border: 'none',
  background: 'transparent',
  color: BRAND.inkMuted,
  cursor: 'pointer',
} as const;
