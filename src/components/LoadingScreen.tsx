import { motion } from 'motion/react';

export function LoadingScreen() {
  return (
    <div className="fixed inset-0 z-50 flex 
      flex-col items-center justify-center bg-white">
      <div className="flex flex-col items-center gap-6">
        
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
          className="text-5xl">
          ⚾
        </motion.div>

        <div className="text-center">
          <p className="text-[10px] text-red-500 
            uppercase tracking-[0.5em] mb-3 
            font-normal">
            14th Ward
          </p>
          <div className="flex items-center gap-1.5 
            justify-center">
            <motion.div 
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500" 
            />
            <motion.div 
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0.2 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500" 
            />
            <motion.div 
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0.4 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500" 
            />
          </div>
          <p className="mt-4 text-[9px] text-slate-400 
            uppercase tracking-widest font-normal">
            Preparing the Draft
          </p>
        </div>

      </div>
    </div>
  );
}
