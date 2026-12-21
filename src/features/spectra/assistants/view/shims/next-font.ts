/** Word's typefaces stay with the app: the view names them and falls back to what the computer has. */
const face = (family: string) => () => ({ className: "", variable: "", style: { fontFamily: family } });
export const Arimo = face("Arimo, Arial, sans-serif");
export const Caladea = face("Caladea, Cambria, serif");
export const Carlito = face("Carlito, Calibri, sans-serif");
export const Cousine = face("Cousine, 'Courier New', monospace");
export const Tinos = face("Tinos, 'Times New Roman', serif");
