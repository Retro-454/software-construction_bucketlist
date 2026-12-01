"""Bucket: a project, its members and their roles (SDD contract 9: Roles and Permissions).

Roles (stored lowercase in bucket_members.role):
    admin   everything, including managing members and roles
    editor  create/edit/complete categories and tasks, add notes and subtasks
    viewer  read-only

Bridging technique: Pseudocode Programming Process (PPP). Each public routine was
first written as pseudocode (see the SDD, Bucket section). Each pseudocode line
became a comment below, and the code was written under its comment.
"""
from __future__ import annotations

from abstract_manager import AbstractManager

ROLES = ("admin", "editor", "viewer")

VIEWER_ACTIONS = {"view"}
EDITOR_ACTIONS = VIEWER_ACTIONS | {
    "add_note", "add_subtask", "complete",
    "create_category", "create_task",
    "edit_content", "delete_content",      # categories and tasks (not the bucket)
}
ADMIN_ACTIONS = EDITOR_ACTIONS | {"edit", "delete", "manage_members"}  # bucket itself + members
ALL_ACTIONS = ADMIN_ACTIONS

ROLE_ACTIONS = {"VIEWER": VIEWER_ACTIONS, "EDITOR": EDITOR_ACTIONS, "ADMIN": ADMIN_ACTIONS}

LAST_ADMIN_MSG = "A bucket must keep at least one admin. Make someone else an admin first."


class Bucket(AbstractManager):
    TABLE = "buckets"
    PK = "bucket_id"
    COLUMNS = ("bucket_name", "progress_summary")
    REQUIRED = ("bucket_name",)

    def can_perform(self, action, actor_id, record_id=None, data=None):
        if action == "create":
            return bool(self.db.execute(
                "SELECT 1 FROM users WHERE user_id = ?", (actor_id,)))
        needed = {"read": "view", "update": "edit", "delete": "delete"}[action]
        return self.has_permission(record_id, actor_id, needed)

    def create(self, data: dict, actor_id: int) -> int:
        """Create a bucket; its creator becomes its first admin."""
        # Store the new bucket using the inherited create
        # (validates fields and checks that the creator exists).
        bucket_id = super().create(data, actor_id)
        try:
            # Add the creator to the bucket's members with the role admin.
            self.db.execute(
                "INSERT INTO bucket_members (bucket_id, user_id, role) "
                "VALUES (?, ?, 'admin')", (bucket_id, actor_id))
        except Exception:
            # If that fails, delete the new bucket so no bucket is left
            # without an admin, and report the error.
            self.db.execute("DELETE FROM buckets WHERE bucket_id = ?", (bucket_id,))
            raise
        # Return the new bucket's ID.
        return bucket_id

    # -- contract 9: Roles and Permissions --
    def get_member_role(self, bucket_id: int, user_id: int) -> str:
        """Report a user's role in the bucket: "ADMIN", "EDITOR", "VIEWER", or "NONE"."""
        # If the bucket ID or user ID is missing, report an invalid-input error.
        if bucket_id is None or user_id is None:
            raise ValueError("bucket_id and user_id must be provided")
        # Look up the user's membership row for this bucket.
        rows = self.db.execute(
            "SELECT role FROM bucket_members WHERE bucket_id = ? AND user_id = ?",
            (bucket_id, user_id))
        # If a row exists, return its role in capitals; otherwise return "NONE".
        return rows[0]["role"].upper() if rows else "NONE"

    def has_permission(self, bucket_id: int, user_id: int, action: str) -> bool:
        """Report whether a user may perform an action in the bucket."""
        # Get the user's role in the bucket, then check it against that role's actions.
        role = self.get_member_role(bucket_id, user_id)
        return action in ROLE_ACTIONS.get(role, set())

    # -- membership management --
    @staticmethod
    def _normalize_role(role) -> str:
        role = role.strip().lower() if isinstance(role, str) else role
        if role not in ROLES:
            raise ValueError('role must be "admin", "editor" or "viewer"')
        return role

    def _admin_count(self, bucket_id: int) -> int:
        return self.db.execute(
            "SELECT COUNT(*) AS n FROM bucket_members WHERE bucket_id = ? AND role = 'admin'",
            (bucket_id,))[0]["n"]

    def _guard_last_admin(self, bucket_id: int, user_id: int) -> None:
        """Refuse a change that would leave the bucket with no admin."""
        if self.get_member_role(bucket_id, user_id) == "ADMIN" and self._admin_count(bucket_id) <= 1:
            raise ValueError(LAST_ADMIN_MSG)

    def _require_manager(self, bucket_id: int, actor_id: int) -> None:
        if self._fetch(bucket_id) is None:
            raise LookupError(f"buckets {bucket_id} not found")
        if not self.has_permission(bucket_id, actor_id, "manage_members"):
            raise PermissionError(f"user {actor_id} may not manage members")

    def add_member(self, bucket_id: int, user_id: int, role: str, actor_id: int) -> bool:
        """Add a user to the bucket, or change their role (admins only)."""
        # Normalize the role; if it is not admin, editor or viewer, report an invalid-input error.
        role = self._normalize_role(role)
        if user_id is None:
            raise ValueError("user_id is required")
        # If the bucket does not exist, report not found; if the actor may not
        # manage members, report a permission error.
        self._require_manager(bucket_id, actor_id)
        # If the user does not exist, report not found.
        if not self.db.execute("SELECT 1 FROM users WHERE user_id = ?", (user_id,)):
            raise LookupError(f"users {user_id} not found")
        # Never demote the last admin.
        if role != "admin":
            self._guard_last_admin(bucket_id, user_id)
        # Insert the membership, or update the role if the user is already a member.
        self.db.execute(
            "INSERT INTO bucket_members (bucket_id, user_id, role) VALUES (?, ?, ?) "
            "ON CONFLICT(bucket_id, user_id) DO UPDATE SET role = excluded.role",
            (bucket_id, user_id, role))
        # Report success.
        return True

    def add_member_by_username(self, bucket_id: int, username: str, role: str, actor_id: int) -> dict:
        """Add (or re-role) a user identified by username (admins only)."""
        role = self._normalize_role(role)
        if not isinstance(username, str) or not username.strip():
            raise ValueError("username is required")
        username = username.strip()
        # Check permission before looking the user up, so non-admins cannot probe usernames.
        self._require_manager(bucket_id, actor_id)
        rows = self.db.execute(
            "SELECT user_id, username FROM users WHERE username = ?", (username,))
        if not rows:
            raise LookupError(f"No user named '{username}'")
        self.add_member(bucket_id, rows[0]["user_id"], role, actor_id)
        return {"user_id": rows[0]["user_id"], "username": rows[0]["username"], "role": role}

    def set_member_role(self, bucket_id: int, user_id: int, role: str, actor_id: int) -> bool:
        """Change the role of someone who is already a member (admins only)."""
        self._require_manager(bucket_id, actor_id)
        if self.get_member_role(bucket_id, user_id) == "NONE":
            raise LookupError(f"user {user_id} is not a member of this bucket")
        return self.add_member(bucket_id, user_id, role, actor_id)

    def remove_member(self, bucket_id: int, user_id: int, actor_id: int) -> bool:
        """Remove a member. Admins can remove anyone; any member can remove themselves."""
        if self._fetch(bucket_id) is None:
            raise LookupError(f"buckets {bucket_id} not found")
        leaving = user_id == actor_id
        if not leaving and not self.has_permission(bucket_id, actor_id, "manage_members"):
            raise PermissionError(f"user {actor_id} may not manage members")
        if self.get_member_role(bucket_id, user_id) == "NONE":
            raise LookupError(f"user {user_id} is not a member of this bucket")
        self._guard_last_admin(bucket_id, user_id)
        self.db.execute(
            "DELETE FROM bucket_members WHERE bucket_id = ? AND user_id = ?",
            (bucket_id, user_id))
        return True

    def list_members(self, bucket_id: int, actor_id: int) -> list[dict]:
        """List a bucket's members with their roles (any member may view)."""
        if self._fetch(bucket_id) is None:
            raise LookupError(f"buckets {bucket_id} not found")
        if not self.has_permission(bucket_id, actor_id, "view"):
            raise PermissionError("You cannot view this bucket")
        return self.db.execute(
            "SELECT u.user_id, u.username, bm.role FROM bucket_members bm "
            "JOIN users u ON u.user_id = bm.user_id WHERE bm.bucket_id = ? "
            "ORDER BY CASE bm.role WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, "
            "u.username COLLATE NOCASE",
            (bucket_id,))

    def list_for_user(self, actor_id: int) -> list[dict]:
        """Only return buckets the authenticated user belongs to."""
        return self.db.execute(
            "SELECT b.bucket_id, b.bucket_name, b.progress_summary, "
            "bm.role FROM buckets b "
            "JOIN bucket_members bm ON bm.bucket_id = b.bucket_id "
            "WHERE bm.user_id = ? ORDER BY b.bucket_id DESC",
            (actor_id,),
        )
