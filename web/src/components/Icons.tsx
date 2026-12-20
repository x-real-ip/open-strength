type P = { size?: number };

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

/** A ring that is nearly closed: the week's points towards the goal. */
export const IconToday = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M12 3.5a8.5 8.5 0 1 1-7.4 4.3" />
    <path d="M12 8v4l2.5 2.5" />
  </svg>
);

/** Seven bars of different height: the week per day. */
export const IconWeek = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M4 20h16M6 16v-3M9 16V9M12 16v-5M15 16V6M18 16v-4" />
  </svg>
);

/** A dumbbell: the gym part of the app. */
export const IconFitness = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12" />
  </svg>
);

export const IconPlus = ({ size = 26 }: P) => (
  <svg {...base(size)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconProgram = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
    <path d="M8 8.5h8M8 12h8M8 15.5h5" />
  </svg>
);

export const IconProgress = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M4 19h16" />
    <path d="M5 15l4.5-4.5 3.5 3L19 7" />
    <path d="M15 7h4v4" />
  </svg>
);

export const IconCoach = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4 20l1-4.3A7.5 7.5 0 1 1 20 12.5z" />
  </svg>
);

export const IconProfile = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="8.5" r="3.8" />
    <path d="M4.5 20c1.3-3.6 4.2-5.3 7.5-5.3s6.2 1.7 7.5 5.3" />
  </svg>
);

export const IconClose = ({ size = 22 }: P) => (
  <svg {...base(size)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconCheck = ({ size = 22 }: P) => (
  <svg {...base(size)} strokeWidth={2.6}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

export const IconChevron = ({ size = 20 }: P) => (
  <svg {...base(size)} className="chev">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export const IconBack = ({ size = 22 }: P) => (
  <svg {...base(size)}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
);

export const IconSwap = ({ size = 20 }: P) => (
  <svg {...base(size)}>
    <path d="M7 4L4 7l3 3M4 7h12M17 20l3-3-3-3M20 17H8" />
  </svg>
);

/** Favourite mark; `filled` when the exercise is a favourite. */
export const IconStar = ({ size = 24, filled = false }: P & { filled?: boolean }) => (
  <svg {...base(size)} fill={filled ? 'currentColor' : 'none'}>
    <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9z" />
  </svg>
);

/** "Never use" mark. */
export const IconBan = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M6 6l12 12" />
  </svg>
);

/** Exercise library in the bottom menu. */
export const IconExercises = ({ size = 24 }: P) => (
  <svg {...base(size)}>
    <path d="M8.2 10.6 7.6 7.9a2.6 2.6 0 0 1 2.55-3.15h3.7a2.6 2.6 0 0 1 2.55 3.15l-.6 2.7" />
    <circle cx="12" cy="14.6" r="5.6" />
  </svg>
);
