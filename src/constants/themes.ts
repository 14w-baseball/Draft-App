import { AppTheme } from '../types';

export interface ThemeConfig {
  name: string;
  id: AppTheme;
  headerBg: string;
  headerText: string;
  headerSubText: string;
  matrixHeader: string;
  matrixHeaderHover: string;
  matrixHeaderText: string;
  matrixHeaderSubText: string;
  matrixCornerText: string;
  sidebarBg: string;
  sidebarHeader: string;
  playerCardBg: string;
  playerCardBorder: string;
  playerCardHover: string;
  accent: string;
  accentHover: string;
  accentText: string;
}

export const THEMES: Record<AppTheme, ThemeConfig> = {
  classic: {
    id: 'classic',
    name: 'Classic League',
    headerBg: 'bg-white',
    headerText: 'text-slate-800',
    headerSubText: 'text-slate-500',
    matrixHeader: 'bg-blue-400',
    matrixHeaderHover: 'hover:bg-blue-500',
    matrixHeaderText: 'text-white',
    matrixHeaderSubText: 'text-blue-50',
    matrixCornerText: 'text-slate-950',
    sidebarBg: 'bg-white',
    sidebarHeader: 'bg-slate-50/50',
    playerCardBg: 'bg-white',
    playerCardBorder: 'border-slate-100',
    playerCardHover: 'hover:border-brand/30 hover:bg-slate-50',
    accent: 'bg-blue-600',
    accentHover: 'hover:bg-blue-700',
    accentText: 'text-white'
  },
  emerald: {
    id: 'emerald',
    name: 'Emerald Park',
    headerBg: 'bg-white',
    headerText: 'text-emerald-900',
    headerSubText: 'text-emerald-600',
    matrixHeader: 'bg-emerald-600',
    matrixHeaderHover: 'hover:bg-emerald-700',
    matrixHeaderText: 'text-white',
    matrixHeaderSubText: 'text-emerald-50',
    matrixCornerText: 'text-emerald-950',
    sidebarBg: 'bg-emerald-50/20',
    sidebarHeader: 'bg-emerald-50/50',
    playerCardBg: 'bg-white',
    playerCardBorder: 'border-emerald-100',
    playerCardHover: 'hover:border-emerald-400 hover:bg-emerald-50/50',
    accent: 'bg-emerald-600',
    accentHover: 'hover:bg-emerald-700',
    accentText: 'text-white'
  },
  night: {
    id: 'night',
    name: 'Night Ball',
    headerBg: 'bg-slate-900',
    headerText: 'text-white',
    headerSubText: 'text-slate-400',
    matrixHeader: 'bg-slate-800',
    matrixHeaderHover: 'hover:bg-slate-700',
    matrixHeaderText: 'text-blue-400',
    matrixHeaderSubText: 'text-slate-400',
    matrixCornerText: 'text-blue-500',
    sidebarBg: 'bg-slate-950',
    sidebarHeader: 'bg-slate-900',
    playerCardBg: 'bg-slate-900',
    playerCardBorder: 'border-slate-800',
    playerCardHover: 'hover:border-blue-500/50 hover:bg-slate-800',
    accent: 'bg-blue-500',
    accentHover: 'hover:bg-blue-400',
    accentText: 'text-white'
  },
  vintage: {
    id: 'vintage',
    name: 'Old School',
    headerBg: 'bg-[#F2E8CF]',
    headerText: 'text-[#386641]',
    headerSubText: 'text-[#6A994E]',
    matrixHeader: 'bg-[#386641]',
    matrixHeaderHover: 'hover:bg-[#1B4332]',
    matrixHeaderText: 'text-[#F2E8CF]',
    matrixHeaderSubText: 'text-[#A7C957]',
    matrixCornerText: 'text-[#386641]',
    sidebarBg: 'bg-[#F2E8CF]/50',
    sidebarHeader: 'bg-[#F2E8CF]',
    playerCardBg: 'bg-[#F2E8CF]',
    playerCardBorder: 'border-[#6A994E]/20',
    playerCardHover: 'hover:bg-[#A7C957]/10 hover:border-[#386641]/50',
    accent: 'bg-[#BC4749]',
    accentHover: 'hover:bg-[#A33D3F]',
    accentText: 'text-white'
  }
};
