from django.http import JsonResponse


def api_status(request):
    return JsonResponse({
        'status': 'ok',
        'app': 'sukoon',
        'message': 'API is running',
    })
