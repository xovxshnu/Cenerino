// Entry for the React Library screen, bundled to www-android/library.js.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LibraryScreen } from './LibraryScreen.tsx';

const root = document.getElementById('libraryRoot');
if (root) createRoot(root).render(<StrictMode><LibraryScreen /></StrictMode>);
