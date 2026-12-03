import { model, models, Schema, type Model } from "mongoose";

const marketplaceSchema = new Schema({}, { timestamps: true, strict: false });

function collectionModel(name: string, collection: string): Model<Record<string, unknown>> {
  return models[name] as Model<Record<string, unknown>> | undefined ??
    model<Record<string, unknown>>(name, marketplaceSchema, collection);
}

export const ArtistProfileModel = collectionModel("ArtistProfile", "artistProfiles");
export const ClientProfileModel = collectionModel("ClientProfile", "clientProfiles");
export const ServicePackageModel = collectionModel("ServicePackage", "servicePackages");
export const PortfolioItemModel = collectionModel("PortfolioItem", "portfolioItems");
export const AvailabilityBlockModel = collectionModel("AvailabilityBlock", "availabilityBlocks");
export const GigModel = collectionModel("Gig", "gigs");
export const ApplicationModel = collectionModel("Application", "applications");
export const ConversationModel = collectionModel("Conversation", "conversations");
export const MessageModel = collectionModel("Message", "messages");
export const ProposalModel = collectionModel("Proposal", "proposals");
export const BookingModel = collectionModel("Booking", "bookings");
export const NotificationModel = collectionModel("Notification", "notifications");
export const SavedArtistModel = collectionModel("SavedArtist", "savedArtists");
export const ReviewModel = collectionModel("Review", "reviews");
export const SupportTicketModel = collectionModel("SupportTicket", "supportTickets");
export const UserSettingsModel = collectionModel("UserSettings", "userSettings");
