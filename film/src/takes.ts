/*
 * The app, filmed: how long each take is, and which second of it is on screen
 * at which second of the film. Places are in the take's own 1600 by 900.
 */
type Cut = [at: number, second: number][];
export const TAKES = {
  home: { fps: 24, frames: 216, cut: [[2.55, 0.5], [3.7, 0.7], [4.6, 1.35], [5.5, 2.0], [6.35, 2.35], [6.9, 2.85], [8.6, 3.4], [9.3, 3.45]] as Cut },
  gpt: {
    fps: 24, frames: 288,
    report: [[9, 4.04], [9.7, 4.15], [12.2, 5.5], [12.9, 6.3], [16.2, 10.6], [17.2, 11]] as Cut,
    chat: [[23.95, 0], [25.1, 1.05], [26.9, 3], [27.5, 3.3]] as Cut,
    library: [[42.1, 11.5], [44.6, 11.93], [45.5, 11.95]] as Cut,
  },
  files: { fps: 24, frames: 264, cut: [[16.7, 0], [17.3, 0.12], [18.2, 0.95], [19.9, 3.05], [21.4, 5.75], [22.7, 8.3], [24.35, 10.9]] as Cut },
  claude: { fps: 24, frames: 77, cut: [[27.2, 0.1], [28, 0.7], [30.1, 3.1]] as Cut },
  word: { fps: 24, frames: 144, at: [800, 450], cut: [[29.65, 0.5], [30.4, 0.9], [33.1, 5.4]] as Cut },
  together: { fps: 24, frames: 180, cut: [[32.7, 0.2], [35.9, 1.3], [36.3, 1.8], [37.1, 2.7], [38, 3.2]] as Cut, hands: { leo: [735, 575], title: [800, 372], spectra: [985, 545] } },
  plan: { fps: 24, frames: 144, at: [538, 450], near: [500, 490], cut: [[37.55, 3.95], [39.7, 4], [40.9, 5.2], [42.7, 5.9]] as Cut },
};
