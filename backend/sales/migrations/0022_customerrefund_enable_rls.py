from django.db import migrations

from core.rls import enable_rls_org_scoped


class Migration(migrations.Migration):

    dependencies = [
        ("sales", "0021_customerrefund"),
    ]

    operations = [
        enable_rls_org_scoped("sales_customerrefund"),
    ]
