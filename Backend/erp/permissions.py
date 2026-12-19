from rest_framework.permissions import BasePermission


class IsAdmin(BasePermission):
    """Allow access only to Admin users."""
    message = "Access restricted to Admin users only."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(user.role == 'admin' or user.is_superuser or user.is_staff)


class IsSupervisor(BasePermission):
    """Allow access only to Supervisor users."""
    message = "Access restricted to Supervisor users only."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'supervisor')


class IsContractor(BasePermission):
    """Allow access only to Contractor users."""
    message = "Access restricted to Contractor users only."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'contractor')


class IsAdminOrSupervisor(BasePermission):
    """Allow access to Admin or Supervisor users."""
    message = "Access restricted to Admin or Supervisor users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'supervisor') or
            user.is_superuser or
            user.is_staff
        )


class IsSandingSupervisor(BasePermission):
    """Allow access only to Supervisors with batch_category = sanding."""
    message = "Access restricted to Sanding Supervisors only."

    def has_permission(self, request, view):
        return bool(
            request.user and
            request.user.is_authenticated and
            request.user.role == 'supervisor' and
            request.user.batch_category == 'sanding'
        )


class IsAdminOrSandingSupervisor(BasePermission):
    """Allow access to Admin or Sanding Supervisors."""
    message = "Access restricted to Admin or Sanding Supervisors."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        if user.role == 'admin' or user.is_superuser or user.is_staff:
            return True
        return user.role == 'supervisor' and user.batch_category == 'sanding'


class IsStoreManager(BasePermission):
    """Allow access to Admin or Store Manager users."""
    message = "Access restricted to Admin or Store Manager users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'store_manager') or
            user.is_superuser or
            user.is_staff
        )


class IsMerchant(BasePermission):
    """Allow access to Admin or Merchant users."""
    message = "Access restricted to Admin or Merchant users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'merchant') or
            user.is_superuser or
            user.is_staff
        )


class IsTallyOperator(BasePermission):
    """Allow access to Admin or Tally Operator users."""
    message = "Access restricted to Admin or Tally Operator users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'tally_operator') or
            user.is_superuser or
            user.is_staff
        )


class IsStoreOrTally(BasePermission):
    """Allow access to Admin, Store Manager, or Tally Operator users."""
    message = "Access restricted to Admin, Store Manager, or Tally Operator users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'store_manager', 'tally_operator') or
            user.is_superuser or
            user.is_staff
        )


class IsSupplierManager(BasePermission):
    """Allow access to Admin, Store Manager, Tally Operator, or Supervisor users to manage supplier profiles."""
    message = "Access restricted to Admin, Store Manager, Tally Operator, or Supervisor users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'store_manager', 'tally_operator', 'supervisor') or
            user.is_superuser or
            user.is_staff
        )


class IsStorePersonnelManager(BasePermission):
    """Allow access to Admin, Store Manager, or Supervisor users to manage contractors and supervisors."""
    message = "Access restricted to Admin, Store Manager, or Supervisor users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'store_manager', 'supervisor') or
            user.is_superuser or
            user.is_staff
        )


class IsContainerSheetUser(BasePermission):
    """Allow access to Admin, Dispatcher, Supervisor, or Merchant users for VCIF Container Sheets."""
    message = "Access restricted to Admin, Dispatcher, Supervisor, or Merchant users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'dispatcher', 'supervisor', 'merchant') or
            user.is_superuser or
            user.is_staff
        )


class IsContainerSheetOffice(BasePermission):
    """Allow office management actions (Excel export/download, delete) for Admin, Supervisor, or Merchant."""
    message = "Access restricted to Admin, Supervisor, or Merchant users."

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        return bool(
            user.role in ('admin', 'supervisor', 'merchant') or
            user.is_superuser or
            user.is_staff
        )


