import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import AdminPage from './pages/AdminPage';
import DriverPage from './pages/DriverPage';
import ExpensesPage from './pages/ExpensesPage';
import IfoodHomologationPage from './pages/IfoodHomologationPage';
import InventoryPage from './pages/InventoryPage';
import ShoppingListPage from './pages/ShoppingListPage';
import DevBanner from './components/DevBanner';

function PrivateRoute({ role, children }) {
  const { session, profile, loading } = useAuth();

  if (loading) {
    return <div className="flex h-screen items-center justify-center text-gray-500">Carregando...</div>;
  }

  if (!session || !profile) {
    return <Navigate to="/login" replace />;
  }

  if (role && profile.role !== role) {
    return <Navigate to={profile.role === 'admin' ? '/admin' : '/entregas'} replace />;
  }

  return children;
}

export default function App() {
  const { profile, session } = useAuth();

  function HomeRedirect() {
    if (!session) return <Navigate to="/login" replace />;
    return <Navigate to={profile?.role === 'admin' ? '/admin' : '/entregas'} replace />;
  }

  return (
    <>
      <DevBanner />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/cadastro" element={<SignupPage />} />

        <Route
          path="/admin"
          element={
            <PrivateRoute role="admin">
              <AdminPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/entregas"
          element={
            <PrivateRoute role="driver">
              <DriverPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/financeiro"
          element={
            <PrivateRoute role="admin">
              <ExpensesPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/homologacao-ifood"
          element={
            <PrivateRoute role="admin">
              <IfoodHomologationPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/estoque"
          element={
            <PrivateRoute role="admin">
              <InventoryPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/lista-de-compras"
          element={
            <PrivateRoute role="admin">
              <ShoppingListPage />
            </PrivateRoute>
          }
        />

        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </>
  );
}
