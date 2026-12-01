import { useState, useEffect } from 'react';

interface UseResizableSidebarProps {
  isResizing: boolean;
  setIsResizing: (v: boolean) => void;
}

export function useResizableSidebar({ isResizing, setIsResizing }: UseResizableSidebarProps) {
  const [sidebarWidth, setSidebarWidth] = useState(400);

  useEffect(() => localStorage.setItem('draft_sidebar_width', sidebarWidth.toString()), [sidebarWidth]);

  useEffect(() => {
    if (isResizing) {
      const handleMouseMove = (e: MouseEvent) => {
        const newWidth = Math.min(Math.max(240, e.clientX), window.innerWidth - 80); // Constraint between 240px and almost full screen
        setSidebarWidth(newWidth);
      };
      
      const handleMouseUp = () => setIsResizing(false);
      
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.userSelect = 'none';

      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.userSelect = 'auto';
      };
    }
  }, [isResizing, setIsResizing]);

  return { sidebarWidth, setSidebarWidth };
}
