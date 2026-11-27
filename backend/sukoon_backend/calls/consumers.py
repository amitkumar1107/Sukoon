import json

from channels.generic.websocket import AsyncWebsocketConsumer


class SignalingConsumer(AsyncWebsocketConsumer):
    rooms = {}

    async def connect(self):
        await self.accept()

    async def disconnect(self, close_code):
        room_name = self.scope.get('url_route', {}).get('kwargs', {}).get('room_name')
        if room_name and room_name in self.rooms:
            users = self.rooms[room_name]
            if self.channel_name in users:
                users.remove(self.channel_name)
            if not users:
                del self.rooms[room_name]

    async def receive(self, text_data=None, bytes_data=None):
        data = json.loads(text_data or '{}')
        event = data.get('event')
        room_name = data.get('room_name') or self.scope.get('url_route', {}).get('kwargs', {}).get('room_name')

        if not room_name:
            return

        if event == 'join_room':
            self.rooms.setdefault(room_name, [])
            if self.channel_name not in self.rooms[room_name]:
                self.rooms[room_name].append(self.channel_name)

            await self.send(text_data=json.dumps({
                'event': 'joined_room',
                'room_name': room_name,
                'user_count': len(self.rooms[room_name]),
            }))
            return

        if room_name not in self.rooms:
            return

        for channel_name in self.rooms[room_name]:
            if channel_name == self.channel_name:
                continue
            await self.channel_layer.send(
                channel_name,
                {
                    'type': 'forward_signal',
                    'payload': data,
                }
            )

    async def forward_signal(self, event):
        await self.send(text_data=json.dumps(event['payload']))
