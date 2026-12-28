import { Icon } from "@/components/icons";

/** The edge of the wax, pressed a little unevenly. */
const WAX = Array.from({ length: 72 }, (_, index) => {
  const angle = (index / 72) * Math.PI * 2;
  const far = 45 + Math.sin(angle * 9) * 2.1 + Math.sin(angle * 4 + 1) * 1.5;
  return `${index ? "L" : "M"}${(50 + Math.cos(angle) * far).toFixed(1)} ${(50 + Math.sin(angle) * far).toFixed(1)}`;
}).join("") + "Z";

/**
 * What closes a finished work's sleeve: the flap that folds over from behind,
 * and the seal pressed on it. How far each is comes from `--fold` and `--seal`,
 * 0 to 1, on anything around it.
 */
export const WorkFlap = () => (
  <span className="work-flap" aria-hidden>
    <span className="work-flap-leaf">
      <svg viewBox="0 0 620 206" preserveAspectRatio="none">
        <path d="M0 8A8 8 0 0 1 8 0H612A8 8 0 0 1 620 8V80C620 91 613 98 602 102L350 192Q310 206 270 192L18 102C7 98 0 91 0 80Z" />
      </svg>
    </span>
    <span className="work-seal">
      <svg viewBox="0 0 100 100"><path d={WAX} /><circle cx="50" cy="50" r="33" /></svg>
      <Icon name="check" size={18} />
    </span>
  </span>
);
