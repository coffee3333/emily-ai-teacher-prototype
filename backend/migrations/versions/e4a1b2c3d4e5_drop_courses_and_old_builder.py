"""Drop courses, modules, and old builder columns.

Revision ID: e4a1b2c3d4e5
Revises: d3c96bc59ba4
Create Date: 2026-12-07 10:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "e4a1b2c3d4e5"
down_revision: Union[str, Sequence[str], None] = "d3c96bc59ba4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.execute(sa.text("DELETE FROM jobs"))
    op.execute(sa.text("DELETE FROM builder_sessions"))

    bind = op.get_bind()
    inspector = sa.inspect(bind)

    for idx in inspector.get_indexes("builder_sessions"):
        if any(c in ("course_id", "module_id") for c in idx["column_names"]) and idx.get("name"):
            op.drop_index(idx["name"], table_name="builder_sessions")

    with op.batch_alter_table("builder_sessions") as batch_op:
        batch_op.drop_column("course_id")
        batch_op.drop_column("module_id")
        batch_op.drop_column("outline")

    for idx in inspector.get_indexes("lessons"):
        if any(c in ("module_id", "position") for c in idx["column_names"]) and idx.get("name"):
            op.drop_index(idx["name"], table_name="lessons")

    with op.batch_alter_table("lessons") as batch_op:
        batch_op.drop_column("module_id")
        batch_op.drop_column("position")

    op.drop_table("modules")
    op.drop_table("courses")


def downgrade() -> None:
    """Downgrade schema."""
    op.create_table(
        "courses",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("language", sa.String(length=10), nullable=False, server_default="en"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="available"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_table(
        "modules",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("course_id", sa.String(length=32), nullable=False),
        sa.Column("key", sa.String(length=80), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["course_id"], ["courses.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("course_id", "key"),
    )
    op.create_index("ix_modules_course_id", "modules", ["course_id"], unique=False)

    with op.batch_alter_table("lessons") as batch_op:
        batch_op.add_column(sa.Column("module_id", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("position", sa.Integer(), nullable=True))
        batch_op.create_index("ix_lessons_module_id", ["module_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_lessons_module_id_modules", "modules", ["module_id"], ["id"], ondelete="CASCADE"
        )

    with op.batch_alter_table("builder_sessions") as batch_op:
        batch_op.add_column(sa.Column("course_id", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("module_id", sa.String(length=32), nullable=True))
        batch_op.add_column(sa.Column("outline", sa.JSON(), nullable=True))
        batch_op.create_index("ix_builder_sessions_course_id", ["course_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_builder_sessions_course_id_courses", "courses", ["course_id"], ["id"], ondelete="CASCADE"
        )
        batch_op.create_foreign_key(
            "fk_builder_sessions_module_id_modules", "modules", ["module_id"], ["id"], ondelete="SET NULL"
        )
