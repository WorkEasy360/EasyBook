from django.db import migrations

from core.rls import enable_rls_org_scoped


class Migration(migrations.Migration):

    dependencies = [
        ("sales", "0023_customeropeningbalance"),
    ]

    operations = [
        enable_rls_org_scoped("sales_customeropeningbalance"),
    ]
