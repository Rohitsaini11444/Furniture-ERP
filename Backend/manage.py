#!/usr/bin/env python
"""Django's command-line utility for administrative tasks."""
import os
import sys
from pathlib import Path


def _apply_dev_runserver_port():
    """Let DEV_SERVER_PORT in Backend/.env set runserver's default port when no port is given."""
    if sys.argv[1:2] != ['runserver']:
        return
    try:
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parent / '.env')
    except ImportError:
        pass
    dev_port = os.environ.get('DEV_SERVER_PORT', '').strip()
    if dev_port:
        from django.core.management.commands.runserver import Command as RunserverCommand
        RunserverCommand.default_port = dev_port


def main():
    """Run administrative tasks."""
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError(
            "Couldn't import Django. Are you sure it's installed and "
            "available on your PYTHONPATH environment variable? Did you "
            "forget to activate a virtual environment?"
        ) from exc
    _apply_dev_runserver_port()
    execute_from_command_line(sys.argv)


if __name__ == '__main__':
    main()