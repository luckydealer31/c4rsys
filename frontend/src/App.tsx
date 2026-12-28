import { Navigate, Route, Routes, useLocation } from "react-router";

import { useEffect } from "react";

import { ApiError } from "./api/client";
import { useMe, useProfilePreferences } from "./auth";
import { OfflineApp } from "./offline/OfflineApp";
import { purgeExpired } from "./offline/drafts";
import { offlineProfile, rememberUser } from "./offline/profile";
import { OnlineDraftPage } from "./pages/inspections/OfflineDrafts";
import { CabinetApp, useSite } from "./cabinet/CabinetApp";
import { StaffApp } from "./staff/StaffApp";
import { StaffAccessPage } from "./pages/settings/StaffAccessPage";
import { Loading } from "./components/ui";
import { AppShell } from "./layout/AppShell";
import { CompanyShell } from "./layout/CompanyShell";
import { ProfilePage } from "./pages/account/ProfilePage";
import { LoginPage } from "./pages/auth/LoginPage";
import { RecoveryPasswordPage, RecoveryRequestPage } from "./pages/auth/RecoveryPage";
import { CompanyNotificationsPage } from "./pages/notifications/CompanyNotifications";
import { NotificationsPage } from "./pages/notifications/NotificationsPage";
import { DevelopersPage } from "./pages/developers/DevelopersPage";
import { CheckPage } from "./pages/documents/CheckPage";
import { SignByLinkPage } from "./pages/documents/Signing";
import { SignedByLinkPage } from "./pages/documents/SignedPdf";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { CompaniesPage } from "./pages/companies/CompaniesPage";
import { ClientPage, ClientsPage } from "./pages/clients/ClientsPage";
import { CounterpartyPage, InvestorPage } from "./pages/clients/Counterparties";
import { NewClientPage, NewContactPage, NewCounterpartyPage, NewInvestorPage } from "./pages/clients/NewCardWizard";
import { LinkRequestsPage } from "./pages/company/LinkRequestsPage";
import { AppsPage } from "./pages/company/AppsPage";
import { OwnAppPage } from "./pages/company/OwnAppPage";
import { TagPage, TagsPage } from "./pages/tags/TagsPage";
import { CompanyPage } from "./pages/company/CompanyPage";
import { ImportPage } from "./pages/imports/ImportPage";
import { ItemPage, NewItemPage } from "./pages/warehouse/ItemPage";
import { StockItemPage, StockVehiclePage } from "./pages/warehouse/Stock";
import { NewPurchasePage, PurchasePage } from "./pages/warehouse/Purchases";
import { InventoryPage } from "./pages/warehouse/Inventory";
import { NewOperationPage, OperationPage, RepackPage } from "./pages/warehouse/Operations";
import { ReceiptPage } from "./pages/warehouse/Receipts";
import { SaleStartPage } from "./pages/warehouse/Sales";
import { WarehousePage } from "./pages/warehouse/WarehousePage";
import { DashboardsPage } from "./pages/company/DashboardsPage";
import { ServiceCatalogPage } from "./pages/service/Catalog";
import { MaintenanceGroupsPage } from "./pages/service/MaintenanceGroups";
import { NewServiceOperationPage } from "./pages/service/NewOperation";
import { ServiceOperationPage } from "./pages/service/OperationPage";
import { TyresPage } from "./pages/tyres/TyresPage";
import { TyreVisitPage } from "./pages/tyres/VisitPage";
import { ServicePage } from "./pages/service/ServicePage";
import { DocumentPage, DocumentsPage } from "./pages/documents/DocumentsPage";
import { TaskPage, TasksPage } from "./pages/tasks/TasksPage";
import { DocumentPrintPage, TemplatePage, TemplatesPage } from "./pages/documents/Templates";
import { DeliveryServicesPage } from "./pages/trips/DeliveryMoney";
import { NewTripPage, TripPage, TripsPage } from "./pages/trips/TripsPage";
import { AccountRecordsPage } from "./pages/finance/MoneyRecords";
import { NewAccountPage } from "./pages/finance/NewAccountPage";
import { FinancePage } from "./pages/finance/FinancePage";
import { OrderPage, OrdersPage } from "./pages/orders/OrdersPage";
import { BookingPage, NewRentalPage } from "./pages/rentals/Booking";
import { RentalPage } from "./pages/rentals/RentalPage";
import { RentalsPage } from "./pages/rentals/RentalsPage";
import { ExtraServicePage, ExtraServicesPage, NewServiceOrderPage, ServiceLinePage } from "./pages/rentals/Services";
import { RentalPolicyPage } from "./pages/settings/RentalPolicyPage";
import { NotificationRulesPage } from "./pages/notifications/RulesPage";
import { LocationPage, LocationsPage } from "./pages/settings/LocationsPage";
import { EmployeePage } from "./pages/settings/EmployeesPage";
import { OrgPage, PositionsPage } from "./pages/settings/OrgPage";
import { ExportPage } from "./pages/settings/ExportPage";
import { DiscountCatalogPage } from "./pages/orders/Discounts";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { PermissionSetsPage } from "./pages/settings/PermissionSetsPage";
import { OwnersPage } from "./pages/ownership/OwnersPage";
import { HoldingsPage } from "./pages/ownership/HoldingsPage";
import { CompanyStatePage } from "./pages/ownership/CompanyStatePage";
import { SetupPage } from "./pages/setup/SetupPage";
import { TariffPage, TariffsPage } from "./pages/tariffs/TariffsPage";
import { NewExtraServicePage, NewTariffPage } from "./pages/rentals/CatalogWizards";
import { EditVehiclePage } from "./pages/vehicles/NewVehiclePage";
import { NewVehiclePage } from "./pages/vehicles/NewVehicleWizard";
import { VehiclePage, VehiclesPage } from "./pages/vehicles/VehiclesPage";
import { SchedulePage } from "./pages/vehicles/SchedulePage";
import { DamagePage } from "./pages/inspections/DamagePage";
import { isMini } from "./mini";
import { AppHome, MiniInspections, MiniMenu, MiniReceipts, MiniWorks } from "./pages/telegram/MiniApp";
import { TelegramEntry } from "./pages/telegram/TelegramEntry";
import { InspectionPage } from "./pages/inspections/InspectionPage";
import { InspectionsPage } from "./pages/inspections/InspectionsPage";
import { NewInspectionPage } from "./pages/inspections/NewInspection";
import { InspectionPolicyPage, InspectionTemplatesPage } from "./pages/inspections/Settings";
import { SearchPage } from "./pages/search/SearchPage";
import { UploadPage } from "./pages/upload/UploadPage";

export function App() {
  const site = useSite();
  if (site.isLoading) {
    return (
      <div className="narrow">
        <Loading />
      </div>
    );
  }
  // The internal interface of the system staff: its own subdomain with its own sign-in
  // (decision В-11.1). Without an answer (no connection) the ordinary interface opens.
  if (site.data?.staff) return <StaffApp />;
  return <MainApp cabinet={site.data?.cabinet ?? false} />;
}

function MainApp({ cabinet }: { cabinet: boolean }) {
  const me = useMe();
  const { pathname } = useLocation();
  useProfilePreferences(me.data);

  // Local drafts kept longer than 7 days after their last change are deleted (§ 10.4.4).
  useEffect(() => {
    void purgeExpired().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (me.data) rememberUser(me.data);
  }, [me.data]);
  const { refetch } = me;
  useEffect(() => {
    const online = () => void refetch();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [refetch]);

  // The window of the Telegram bot signs in by itself, whoever is signed in here or nobody.
  if (window.location.pathname === "/tg") return <TelegramEntry />;

  // The public check of a signed file is one for everybody, signed in or not (decision П-9).
  if (pathname === "/check") return <CheckPage />;

  // The codes of the data for the developers of companies' applications: open to everybody by a
  // link, no account is needed (customer's decision of 28.12.2026, § 25.7.5).
  if (pathname === "/developers") return <DevelopersPage />;

  if (me.isLoading) {
    return (
      <div className="narrow">
        <Loading />
      </div>
    );
  }
  const user = me.data ?? null;

  // No connection: an employee who signed in on this device earlier works with local drafts
  // of inspections only (§ 10.4.3).
  if (!user && me.error instanceof ApiError && me.error.status === 0) {
    const profile = offlineProfile();
    if (profile) return <OfflineApp profile={profile} onRetry={() => void refetch()} retrying={me.isFetching} />;
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/sign/:token" element={<SignByLinkPage />} />
        <Route path="/signed/:token" element={<SignedByLinkPage />} />
        <Route path="/recover" element={<RecoveryRequestPage />} />
        <Route path="/recover/:token" element={<RecoveryPasswordPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  // The window of the Telegram bot shows the short version only (customer's decision of
  // 23.11.2026): the profile, the list of companies and the rest lead back to its menu.
  if (isMini() && !/^\/(app$|c\/)/.test(pathname)) return <Navigate to="/app" replace />;

  // The domain of the personal cabinet shows only the cabinet (decision of 30.10.2026).
  if (cabinet) return <CabinetApp user={user} />;

  return (
    <Routes>
      <Route path="/sign/:token" element={<SignByLinkPage />} />
      <Route path="/signed/:token" element={<SignedByLinkPage />} />
      <Route
        path="/notifications"
        element={
          <AppShell user={user}>
            <NotificationsPage />
          </AppShell>
        }
      />
      <Route
        path="/profile"
        element={
          <AppShell user={user}>
            <ProfilePage user={user} />
          </AppShell>
        }
      />
      <Route
        path="/companies"
        element={
          <AppShell user={user}>
            <CompaniesPage user={user} />
          </AppShell>
        }
      />
      <Route path="/app" element={<AppHome />} />
      <Route
        path="/invitations"
        element={
          <Navigate to="/companies" replace />
        }
      />
      <Route path="/c/:cmp" element={<CompanyShell user={user} />}>
        <Route index element={<Navigate to="company" replace />} />
        <Route path="company" element={<CompanyPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="link-requests" element={<LinkRequestsPage />} />
        <Route path="link-requests/:id" element={<LinkRequestsPage />} />
        <Route path="dashboards" element={<DashboardsPage />} />
        <Route path="company/locations" element={<LocationsPage />} />
        <Route path="company/locations/:id" element={<LocationPage />} />
        <Route path="setup" element={<SetupPage />} />
        <Route path="rentals" element={<RentalsPage />} />
        <Route path="rentals/new" element={<NewRentalPage />} />
        <Route path="rentals/book" element={<BookingPage />} />
        <Route path="rentals/:id" element={<RentalPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="orders/:id" element={<OrderPage />} />
        <Route path="vehicles" element={<VehiclesPage />} />
        <Route path="vehicles/new" element={<NewVehiclePage />} />
        <Route path="vehicles/schedule" element={<SchedulePage />} />
        <Route path="vehicles/:id" element={<VehiclePage />} />
        <Route path="vehicles/:id/edit" element={<EditVehiclePage />} />
        <Route path="app" element={<MiniMenu />} />
        <Route path="app/inspections" element={<MiniInspections />} />
        <Route path="app/receipts" element={<MiniReceipts />} />
        <Route path="app/works" element={<MiniWorks />} />
        <Route path="inspections" element={<InspectionsPage />} />
        <Route path="inspections/new" element={<NewInspectionPage />} />
        <Route path="inspections/drafts/:draftId" element={<OnlineDraftPage />} />
        <Route path="inspections/:id" element={<InspectionPage />} />
        <Route path="damages/:id" element={<DamagePage />} />
        <Route path="settings/inspection-templates" element={<InspectionTemplatesPage />} />
        <Route path="settings/inspection-policy" element={<InspectionPolicyPage />} />
        <Route path="clients" element={<ClientsPage />} />
        <Route path="clients/new" element={<NewClientPage />} />
        <Route path="clients/contact/new" element={<NewContactPage />} />
        <Route path="clients/counterparties/new" element={<NewCounterpartyPage />} />
        <Route path="clients/counterparties/:id" element={<CounterpartyPage />} />
        <Route path="clients/investors/new" element={<NewInvestorPage />} />
        <Route path="clients/investors/:id" element={<InvestorPage />} />
        <Route path="clients/:id" element={<ClientPage />} />
        <Route path="service" element={<ServicePage />} />
        <Route path="trips" element={<TripsPage />} />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="notifications" element={<CompanyNotificationsPage />} />
        <Route path="tasks/:id" element={<TaskPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="documents/templates" element={<TemplatesPage />} />
        <Route path="documents/templates/:id" element={<TemplatePage />} />
        <Route path="documents/:id" element={<DocumentPage />} />
        <Route path="documents/:id/print/:version" element={<DocumentPrintPage />} />
        <Route path="trips/new" element={<NewTripPage />} />
        <Route path="trips/services" element={<DeliveryServicesPage />} />
        <Route path="trips/:id" element={<TripPage />} />
        <Route path="service/works" element={<ServiceCatalogPage />} />
        <Route path="service/operations/new" element={<NewServiceOperationPage />} />
        <Route path="service/operations/:id" element={<ServiceOperationPage />} />
        <Route path="tyres" element={<TyresPage />} />
        <Route path="tyres/visits/:id" element={<TyreVisitPage />} />
        <Route path="warehouse" element={<WarehousePage />} />
        <Route path="warehouse/items/new" element={<NewItemPage />} />
        <Route path="warehouse/import" element={<ImportPage />} />
        <Route path="imports" element={<ImportPage />} />
        <Route path="warehouse/items/:id" element={<ItemPage />} />
        <Route path="warehouse/stock/vehicle/:id" element={<StockVehiclePage />} />
        <Route path="warehouse/stock/:id" element={<StockItemPage />} />
        <Route path="warehouse/receipts/new" element={<ReceiptPage />} />
        <Route path="warehouse/receipts/:id" element={<ReceiptPage />} />
        <Route path="warehouse/operations/new" element={<NewOperationPage />} />
        <Route path="warehouse/operations/:id" element={<OperationPage />} />
        <Route path="warehouse/repack" element={<RepackPage />} />
        <Route path="warehouse/sale" element={<SaleStartPage />} />
        <Route path="warehouse/inventories/:id" element={<InventoryPage />} />
        <Route path="warehouse/purchases/new" element={<NewPurchasePage />} />
        <Route path="warehouse/purchases/:id" element={<PurchasePage />} />
        <Route path="finance" element={<FinancePage />} />
        <Route path="finance/accounts/new" element={<NewAccountPage />} />
        <Route path="finance/accounts/:id" element={<AccountRecordsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        {/* The second page of the tab «Locations» (customer's decision of 28.12.2026). */}
        <Route path="company/apps" element={<AppsPage />} />
        <Route path="apps/:id" element={<OwnAppPage />} />
        <Route path="company/tags" element={<TagsPage />} />
        <Route path="company/tags/:id" element={<TagPage />} />
        {/* The settings are one place, in the menu on the left (decision of 04.12.2026); the old
            addresses lead there. */}
        <Route path="company/settings" element={<Navigate to="../settings" replace />} />
        <Route path="settings/company" element={<Navigate to="../settings" replace />} />
        <Route path="settings/org" element={<OrgPage />} />
        <Route path="settings/positions" element={<PositionsPage />} />
        <Route path="settings/permission-sets" element={<PermissionSetsPage />} />
        <Route path="settings/owners" element={<OwnersPage />} />
        <Route path="settings/holdings" element={<HoldingsPage />} />
        <Route path="settings/state" element={<CompanyStatePage />} />
        <Route path="settings/rental" element={<RentalPolicyPage />} />
        <Route path="settings/maintenance-groups" element={<MaintenanceGroupsPage />} />
        <Route path="settings/notifications" element={<NotificationRulesPage />} />
        <Route path="settings/export" element={<ExportPage />} />
        <Route path="settings/staff-access" element={<StaffAccessPage />} />
        <Route path="settings/discounts" element={<DiscountCatalogPage />} />
        <Route path="settings/locations" element={<Navigate to="../company/locations" replace />} />
        <Route path="rentals/tariffs" element={<TariffsPage />} />
        <Route path="rentals/tariffs/new" element={<NewTariffPage />} />
        <Route path="rentals/services/new" element={<NewExtraServicePage />} />
        <Route path="rentals/services" element={<ExtraServicesPage />} />
        <Route path="rentals/services/order" element={<NewServiceOrderPage />} />
        <Route path="rentals/services/:id" element={<ExtraServicePage />} />
        <Route path="rentals/service-lines/:id" element={<ServiceLinePage />} />
        <Route path="rentals/tariffs/:id" element={<TariffPage />} />
        <Route path="settings/tariffs" element={<Navigate to="../rentals/tariffs" replace />} />
        <Route path="clients/employees/:id" element={<EmployeePage />} />
        <Route path="settings/employees" element={<Navigate to="../clients?tab=employees" replace />} />
      </Route>
      <Route
        path="*"
        element={<Navigate to={user.has_full_name ? "/companies" : "/profile"} replace />}
      />
    </Routes>
  );
}
