from django.contrib import admin
from django.urls import include, path
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthView(APIView):
    def get(self, request):
        return Response({"status": "ok", "service": "sukoon-backend"})


urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/health/', HealthView.as_view(), name='health-check'),
    path('api/', include('core.urls')),
    path('api/users/', include('users.urls')),
    path('api/calls/', include('calls.urls')),
]
