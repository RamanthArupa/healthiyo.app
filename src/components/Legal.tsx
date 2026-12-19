// Public legal pages: /privacy and /terms. No sign-in required.

import BackButton from './BackButton';

interface Props {
  kind: 'privacy' | 'terms';
  onBack?: () => void;
}

const DRAFT = 'Draft for the buildathon, not legal advice.';

export default function Legal({ kind, onBack }: Props) {
  return (
    <div className="sheet legal">
      <div className="sheet-head">
        {onBack && <BackButton onClick={onBack} />}
        <a className="page-lockup" href="/" aria-label="Healthiyo">
          <img src="/brand/lockup-960.png" alt="Healthiyo" width={160} />
        </a>
        <span className="step-count">{DRAFT}</span>
      </div>

      {kind === 'privacy' ? (
        <>
          <h2>Privacy policy</h2>
          <p className="hint">{DRAFT}</p>

          <h3>What we store</h3>
          <p>
            Family profiles hold only nicknames and facts: nickname, age band, health conditions, allergies, diets, goals
            and trigger foods. We also store your scans and verdicts, your reaction log, your credit history and payment
            orders, event menus you create, and label photos you send for reading.
          </p>

          <h3>Where it is stored</h3>
          <p>
            Account data is stored in Supabase, in the EU (Ireland). The app server runs on Render in Frankfurt. Label
            photos are kept private and are deleted with your account.
          </p>

          <h3>What is sent to other services</h3>
          <p>
            Label photos and onboarding free-text answers go to Fireworks AI to be read into fixed fields, with nicknames
            removed. Your name and email are never sent to the model. Barcodes are looked up on Open Food Facts and Open
            Beauty Facts.
          </p>

          <h3>What we never do</h3>
          <p>
            There are no ads and we never sell your data. Sponsored swap placements never use personal data.
          </p>

          <h3>How long we keep it</h3>
          <p>Your data is kept until you delete it.</p>

          <h3>Your choices</h3>
          <p>
            On the Account screen you can <strong>Download my data</strong> to export everything as one JSON file, and{' '}
            <strong>Delete my account and data</strong> to remove your account, profiles, scans, reactions, credits, event
            menus and label photos.
          </p>

          <h3>Contact</h3>
          <p>
            Questions about privacy: <a href="mailto:hello@healthiyo.com">hello@healthiyo.com</a>.
          </p>
        </>
      ) : (
        <>
          <h2>Terms of use</h2>
          <p className="hint">{DRAFT}</p>

          <h3>Not medical advice</h3>
          <p>Healthiyo is not medical advice. Always read the pack and ask a doctor about allergies and health conditions.</p>

          <h3>Verdicts can be wrong</h3>
          <p>
            Verdicts are calculated by rules from the ingredients and nutrient values that are listed. Labels and product
            data can be incomplete or wrong, so a verdict can be wrong too.
          </p>

          <h3>Event menus</h3>
          <p>Event menus show only what the organiser listed. Check with the kitchen about cross-contact.</p>

          <h3>Credits</h3>
          <p>Scan credits are pay-as-you-go and are not refundable. Red results are always shown free.</p>

          <h3>Demo data</h3>
          <p>Demo profiles and sample data in the app are synthetic.</p>
        </>
      )}

      <footer className="attribution">{DRAFT}</footer>
    </div>
  );
}
