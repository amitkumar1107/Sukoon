from django.urls import path

from .views import create_session, list_sessions, update_session

urlpatterns = [
    path('create/', create_session, name='session-create'),
    path('list/', list_sessions, name='session-list'),
    path('<int:session_id>/update/', update_session, name='session-update'),
]
