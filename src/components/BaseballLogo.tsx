import React from 'react';

export function BaseballLogo({ className = "", scale = 1 }: { className?: string, scale?: number }) {
  return (
    <div className={`flex flex-col items-center select-none cursor-default ${className} origin-center`} style={{ transform: `scale(${scale})` }}>
      <div className="flex items-center leading-none mb-1">
        <span className="text-2xl font-[1000] italic tracking-tighter text-red-600 uppercase drop-shadow-sm leading-none">
          14
        </span>
        <div className="flex flex-col ml-0.5 leading-[0.8] items-start">
          <span className="text-[10px] font-black italic text-red-600 uppercase tracking-tight">TH</span>
          <span className="text-[12px] font-black italic text-red-600 uppercase tracking-tighter">WARD</span>
        </div>
      </div>
      <div className="w-[48px] h-[2px] bg-red-600" />
      <span className="text-[9px] font-[1000] italic text-red-600 uppercase tracking-[0.15em] mt-1">
        BASEBALL
      </span>
    </div>
  );
}
