from django.shortcuts import render
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from users.models import UserProfile

from .models import SessionCall
from .serializers import SessionCallSerializer


@api_view(['POST'])
def create_session(request):
    seeker_id = request.data.get('seeker_id')
    listener_id = request.data.get('listener_id')

    if not seeker_id or not listener_id:
        return Response({'detail': 'seeker_id and listener_id are required.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        seeker = UserProfile.objects.get(id=seeker_id)
        listener = UserProfile.objects.get(id=listener_id)
    except UserProfile.DoesNotExist:
        return Response({'detail': 'Invalid user ids provided.'}, status=status.HTTP_404_NOT_FOUND)

    if seeker.role != 'seeker':
        return Response({'detail': 'The seeker user must have the seeker role.'}, status=status.HTTP_400_BAD_REQUEST)

    if listener.role != 'listener':
        return Response({'detail': 'The selected listener must have the listener role.'}, status=status.HTTP_400_BAD_REQUEST)

    if listener.availability != 'available':
        return Response({'detail': 'Listener is currently unavailable for a new call.'}, status=status.HTTP_409_CONFLICT)

    if SessionCall.objects.filter(
        seeker=seeker,
        listener=listener,
        status__in=['waiting', 'connected'],
    ).exists():
        return Response({'detail': 'A call with this seeker and listener is already in progress.'}, status=status.HTTP_409_CONFLICT)

    listener.availability = 'busy'
    listener.save(update_fields=['availability'])

    session = SessionCall.objects.create(seeker=seeker, listener=listener, status='waiting')
    return Response(SessionCallSerializer(session).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
def list_sessions(request):
    sessions = SessionCall.objects.all().order_by('-started_at')
    serializer = SessionCallSerializer(sessions, many=True)
    return Response(serializer.data, status=status.HTTP_200_OK)


@api_view(['PATCH'])
def update_session(request, session_id):
    try:
        session = SessionCall.objects.get(id=session_id)
    except SessionCall.DoesNotExist:
        return Response({'detail': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)

    new_status = request.data.get('status', session.status)
    session.status = new_status
    session.notes = request.data.get('notes', session.notes)

    if new_status in ['waiting', 'connected']:
        session.listener.availability = 'busy'
    elif new_status == 'ended':
        session.listener.availability = 'available'

    session.listener.save(update_fields=['availability'])
    session.save()
    return Response(SessionCallSerializer(session).data, status=status.HTTP_200_OK)
