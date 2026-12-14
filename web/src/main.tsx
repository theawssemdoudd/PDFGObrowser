import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { AccountProvider } from './account';

createRoot(document.getElementById('root')!).render(
  <AccountProvider>
    <App />
  </AccountProvider>
);
