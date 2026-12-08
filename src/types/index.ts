export type UserRole = 'super_admin' | 'main_admin' | 'admin' | 'sub_admin' | 'hr' | 'program_manager' | 'city_manager' | 'supervisor' | 'field_executive' | 'client';

export interface AuthUser {
  id: string; org_id: string; name: string; email: string; role: UserRole;
  employee_id?: string; zone_id?: string; avatar_url?: string;
  mobile?: string;
  client_id?: string; // Optional: only if user belongs to a client
  permissions?: string[]; // legacy per-user grants (user_module_permissions)
  enabled_modules?: string[]; // per-client entitlements (source: client_modules, i.e. exactly what Client Management ticked)
  /** True when enabled_modules is the complete list: empty means nothing, not "unknown, show everything". */
  entitlements_strict?: boolean;
  enabled_packages?: string[]; // package SKUs the client owns: field_force | distribution | crm | business | system | people | audit
  assigned_cities?: string[];
  // Resolved city NAMES (from user_city_assignments → cities.name). Used
  // by the CityScopePicker to render a per-tenant city filter. Backed by
  // /auth/me; missing on older sessions, in which case the picker falls
  // back to the tenant's full city list.
  assigned_city_names?: string[];
  role_assigned_cities?: string[];
  // Org-role identity, surfaced by /auth/me when the user has a designation
  // assigned via Settings → Roles. Used by the CRM UI to gate write actions:
  // a "Consumer Champion" (data_scope='own') sees their own leads only and
  // therefore must NOT be allowed to reassign — the picker / Assign button
  // disappear when this is 'own'.
  org_role_id?: string | null;
  org_role_name?: string | null;
  org_role_data_scope?: 'own' | 'team' | 'all' | null;
  is_active: boolean;
}

export interface Client {
  id: string;
  org_id: string;
  name: string;
  contact_person?: string;
  email?: string;
  phone?: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
  modules: string[]; // List of assigned module IDs (e.g., 'reports', 'analytics')
  // Cross-project linkage + seat cap (read via inline casts in Client Management).
  login_org_id?: string | null;
  data_project_key?: string | null;
  data_client_id?: string | null;
  max_active_users?: number | null;
  // Does this client's production org already have a staging org promoting
  // into it? Drives whether Client Management shows "Login" or "Create
  // staging" for the staging environment row.
  has_staging?: boolean;
  // Per-client app-UI customization (menu / bottom-tab / CRM-More visibility).
  // Returned by the client PATCH; also readable under settings.app_ui.
  app_ui?: import('../lib/appCustomization').AppCustomization;
  settings?: { app_ui?: import('../lib/appCustomization').AppCustomization } & Record<string, unknown>;
}

export interface AuthSession {
  user: AuthUser; access_token: string; expires_at: number;
  /**
   * Long-lived (30d, rolling) Supabase refresh token. Used by the API
   * client to silently rotate the short-lived access_token on 401 so the
   * user stays signed in until they explicitly hit Sign Out.
   */
  refresh_token?: string;
}

export interface FieldExecutive {
  id: string; name: string; employee_id: string; mobile: string; email?: string;
  zone_name?: string; supervisor_name?: string;
  status: 'active' | 'inactive' | 'suspended';
  is_checked_in: boolean; check_in_time?: string;
  today_cc: number; today_ecc: number; today_hours: number;
  monthly_attendance: number; on_break: boolean;
  location?: { lat: number; lng: number; updated_at: string };
  joined_date: string;
}

export interface DashboardStats {
  total_fes: number; checked_in_today: number; total_cc_today: number;
  total_ecc_today: number; avg_hours_today: number; attendance_rate: number;
  ecc_rate: number; active_sos: number; offline_forms: number; low_stock_alerts: number;
}

export interface ApiResponse<T = unknown> {
  success: boolean; data?: T; error?: string; message?: string;
  pagination?: { page: number; limit: number; total: number; pages: number; };
}

export interface CCForm {
  id: string; fe_id: string; fe_name: string; outlet_name: string;
  outlet_type: string; consumer_age: string; consumer_gender: string;
  product_shown: string; consumer_reaction: string; is_ecc: boolean;
  photo_url?: string; remarks?: string; submitted_at: string;
  is_offline: boolean; synced: boolean;
}

export interface StockItem {
  id: string; name: string; sku: string;
  category: 'product' | 'tool' | 'asset';
  total_qty: number; allocated_qty: number; consumed_qty: number; remaining_qty: number;
}

export interface BroadcastQuestion {
  id: string; question: string; options: string[]; correct_option?: number;
  is_urgent: boolean; response_count: number; total_target: number;
  deadline?: string; created_at: string;
}

export interface Notification {
  id: string; title: string; body: string;
  target_type: 'all' | 'zone' | 'individual' | 'role';
  sent_at: string; read_count: number; total_target: number;
  type: 'info' | 'alert' | 'broadcast' | 'training' | 'sos';
}
