/* What is behind the windows of a computer: a picture for the Mac and one for Windows. */

/** A Mac's picture: hills at first light. */
export const Hills = () => (
  <svg className="dk-picture" viewBox="0 0 1360 800" preserveAspectRatio="xMidYMid slice" aria-hidden>
    <defs>
      <linearGradient id="dk-sky" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#5f86c9" /><stop offset=".42" stopColor="#b7b6dc" /><stop offset=".68" stopColor="#f6cdb9" /></linearGradient>
      <radialGradient id="dk-sun" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#fff3d8" /><stop offset=".18" stopColor="#ffe2ba" stopOpacity=".9" /><stop offset="1" stopColor="#ffd2ac" stopOpacity="0" /></radialGradient>
      {[["a", "#a9a6d6", "#d9b9c9"], ["b", "#7f86c4", "#b79fc3"], ["c", "#5566a8", "#8779b0"], ["d", "#35477f", "#57528e"], ["e", "#1f2f5b", "#2d3364"]].map(([id, top, foot]) => (
        <linearGradient key={id} id={`dk-hill-${id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={foot} /></linearGradient>
      ))}
    </defs>
    <path fill="url(#dk-sky)" d="M0 0h1360v800H0z" />
    <circle cx="905" cy="418" r="330" fill="url(#dk-sun)" />
    <path fill="url(#dk-hill-a)" d="M0 470c120-46 214-24 330-62 104-34 190-92 300-54 92 32 150 84 262 70 128-16 210-88 330-52 60 18 100 40 138 46v382H0z" />
    <path fill="url(#dk-hill-b)" d="M0 548c110-14 180-76 306-78 130-2 196 74 330 70 150-4 232-96 384-86 140 10 230 70 340 58v288H0z" />
    <path fill="url(#dk-hill-c)" d="M0 590c150-54 280-8 420 18 160 30 270-34 420-38 190-6 330 74 520 18v212H0z" />
    <path fill="url(#dk-hill-d)" d="M0 676c190-62 330-34 500-4 190 34 330-46 520-32 130 10 240 44 340 24v136H0z" />
    <path fill="url(#dk-hill-e)" d="M0 742c230-48 420 14 640 8 260-8 470-50 720-14v64H0z" />
  </svg>
);

/** A Windows one: sheets of light folded over each other. */
export const Petals = () => (
  <svg className="dk-picture" viewBox="0 0 1360 800" preserveAspectRatio="xMidYMid slice" aria-hidden>
    <defs>
      <linearGradient id="dk-air" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#b9d6f2" /><stop offset=".55" stopColor="#dbe9f8" /><stop offset="1" stopColor="#a9c8ee" /></linearGradient>
      {[["a", "#d4ecff", "#78b6f7"], ["b", "#a5d5ff", "#3f8df0"], ["c", "#7cbcff", "#1f66de"], ["d", "#56a2fb", "#1648bd"], ["e", "#3b86f2", "#0c2f92"]].map(([id, top, foot]) => (
        <linearGradient key={id} id={`dk-fold-${id}`} x1="0" x2=".7" y1="0" y2="1"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={foot} /></linearGradient>
      ))}
    </defs>
    <path fill="url(#dk-air)" d="M0 0h1360v800H0z" />
    <path fill="url(#dk-fold-a)" d="M-40 640C220 330 470 560 700 300 900 74 1130 40 1420 150v690H-40z" opacity=".8" />
    <path fill="url(#dk-fold-b)" d="M-40 720c280-250 500-40 760-270 200-178 420-230 700-120v510H-40z" opacity=".85" />
    <path fill="url(#dk-fold-c)" d="M-40 770c320-190 540-10 800-200 210-154 410-170 660-60v330H-40z" opacity=".9" />
    <path fill="url(#dk-fold-d)" d="M120 830c260-160 480-50 700-170 210-116 400-110 600-20v200H120z" />
    <path fill="url(#dk-fold-e)" d="M380 840c200-110 380-50 560-120 180-70 320-60 480-10v130H380z" />
  </svg>
);
