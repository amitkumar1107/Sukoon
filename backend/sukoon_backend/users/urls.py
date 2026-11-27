from django.urls import path

from .views import list_listeners, login_user, register_user, user_profile

urlpatterns = [
    path('register/', register_user, name='user-register'),
    path('login/', login_user, name='user-login'),
    path('listeners/', list_listeners, name='listeners-list'),
    path('profile/<int:user_id>/', user_profile, name='user-profile'),
]
