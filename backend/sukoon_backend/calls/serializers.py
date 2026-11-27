from rest_framework import serializers

from .models import SessionCall


class SessionCallSerializer(serializers.ModelSerializer):
    class Meta:
        model = SessionCall
        fields = (
            'id',
            'seeker',
            'listener',
            'status',
            'started_at',
            'ended_at',
            'notes',
        )
