interface Props {
  onClose: () => void;
}

const ITEMS: { title: string; detail: string }[] = [
  { title: 'Meal and calorie checks', detail: 'Checking whole meals and daily calorie totals.' },
  { title: 'GLP-1 support', detail: 'Support for people on GLP-1 medicines.' },
  {
    title: 'Condition pathways',
    detail: 'Detailed guidance for diabetes, hypertension, COPD, CKD, heart disease and stroke.',
  },
  { title: 'Medicines', detail: 'Checking medicines and how they interact.' },
];

export default function ComingSoon({ onClose }: Props) {
  return (
    <div className="sheet">
      <div className="sheet-head">
        <button type="button" className="link-btn" onClick={onClose}>
          Back
        </button>
        <span className="step-count">Coming soon</span>
      </div>

      <h2>Coming soon</h2>
      <p className="hint">These are not built yet. Healthiyo today covers barcode and label checks for food and cosmetics.</p>

      {ITEMS.map((item) => (
        <div key={item.title} className="card">
          <h3>{item.title}</h3>
          <p className="hint">{item.detail}</p>
        </div>
      ))}
    </div>
  );
}
