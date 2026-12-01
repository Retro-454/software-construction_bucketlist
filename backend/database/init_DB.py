"""Creates the local SQLite database the first time it is run.

Usage (from the repo root):
    python backend/database/init_db.py            # create the DB if it does not exist
    python backend/database/init_db.py --reset    # delete and rebuild it (wipes all data)

Uses only the Python standard library, so there is nothing to install.
"""
import argparse
import sqlite3
from pathlib import Path

baseDir = Path(__file__).resolve().parent
schemaPath = baseDir / "schema.sql"
dbPath = baseDir / "bucketlist.db"   # git-ignored; each developer has their own copy


def get_connection():
    """Open a connection with foreign keys enforced. Import this from the backend."""
    connection = sqlite3.connect(dbPath)
    connection.execute("PRAGMA foreign_keys = ON")
    connection.row_factory = sqlite3.Row
    return connection


def _migrate_roles(connection):
    """Older databases only allow the roles leader/member. Rebuild bucket_members
    so it allows admin/editor/viewer, converting leader -> admin and member -> editor."""
    row = connection.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bucket_members'"
    ).fetchone()
    if row is None or "'viewer'" in row[0]:
        return  # fresh database, or already migrated
    connection.executescript("""
        PRAGMA foreign_keys = OFF;
        BEGIN;
        CREATE TABLE bucket_members_new (
            bucket_id  INTEGER NOT NULL REFERENCES buckets(bucket_id) ON DELETE CASCADE,
            user_id    INTEGER NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
            role       TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
            PRIMARY KEY (bucket_id, user_id)
        );
        INSERT INTO bucket_members_new (bucket_id, user_id, role)
            SELECT bucket_id, user_id,
                   CASE role WHEN 'leader' THEN 'admin' WHEN 'member' THEN 'editor' ELSE role END
            FROM bucket_members;
        DROP TABLE bucket_members;
        ALTER TABLE bucket_members_new RENAME TO bucket_members;
        CREATE INDEX IF NOT EXISTS idx_members_user ON bucket_members(user_id);
        COMMIT;
        PRAGMA foreign_keys = ON;
    """)
    print("Migrated bucket roles to admin / editor / viewer")


def init_db(isReset=False):
    if isReset and dbPath.exists():
        dbPath.unlink()
        print(f"Deleted {dbPath.name}")

    isNew = not dbPath.exists()
    connection = get_connection()
    try:
        connection.executescript(schemaPath.read_text())
        connection.commit()
        _migrate_roles(connection)
    finally:
        connection.close()

    print(("Created" if isNew else "Verified") + f" database at {dbPath}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Set up the Bucket List database.")
    parser.add_argument("--reset", action="store_true", help="delete and rebuild the database")
    args = parser.parse_args()
    init_db(args.reset)