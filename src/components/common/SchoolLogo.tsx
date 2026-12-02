import React from 'react';

export const SchoolLogo: React.FC<{ size?: 'sm' | 'md' | 'lg' }> = ({ size = 'md' }) => {
  const boxSize =
    size === 'sm' ? 'h-9 w-9 rounded-lg' : size === 'lg' ? 'h-14 w-14 rounded-xl' : 'h-11 w-11 rounded-xl';
  const iconSize = size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-8 w-8' : 'h-6 w-6';

  return (
    <div
      className={`${boxSize} bg-[#047857] text-white flex items-center justify-center shadow-sm border border-emerald-400/30 shrink-0`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="none" className={iconSize}>
        <path
          d="M12 3L2 8.2L12 13.4L22 8.2L12 3Z"
          fill="currentColor"
          fillOpacity="0.95"
        />
        <path
          d="M6 10.8V16.2C6 18.6 8.69 20.5 12 20.5C15.31 20.5 18 18.6 18 16.2V10.8L12 13.9L6 10.8Z"
          fill="#A7F3D0"
        />
        <path
          d="M20 9.5V16.5"
          stroke="#FBBF24"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="20" cy="17.5" r="1.2" fill="#FBBF24" />
      </svg>
    </div>
  );
};
