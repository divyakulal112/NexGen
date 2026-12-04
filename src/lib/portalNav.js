import { History, LayoutDashboard, PlusCircle } from 'lucide-react';

export const CITIZEN_NAV = [
  { to: '/citizen', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/citizen/submit', label: 'Report Issue', icon: PlusCircle },
  { to: '/citizen/history', label: 'My History', icon: History },
];

export const OFFICER_NAV = [
  { to: '/officer', label: 'Department Queue', icon: LayoutDashboard, end: true },
];

export const ADMIN_NAV = [
  { to: '/admin', label: 'Supervisory Console', icon: LayoutDashboard, end: true },
];
